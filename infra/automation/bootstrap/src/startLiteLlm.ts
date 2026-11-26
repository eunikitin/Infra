import type { OpenTofuStateOptions } from '@infra/opentofu'
import type { ChatGptAuthDeployment } from '@infra/service-litellm'
import type { Buffer } from 'node:buffer'
import type { IncomingMessage } from 'node:http'
import { readFile } from 'node:fs/promises'
import { get } from 'node:https'
import { join } from 'node:path'
import process from 'node:process'
import { json } from 'node:stream/consumers'
import { setTimeout as delay } from 'node:timers/promises'
import { rootCaPemPath } from '@infra/env-openbao'
import { initializeStack, listStackResourceAddresses, readStackOutput } from '@infra/opentofu'
import { authorizeChatGptAccounts, ensureLiteLlmVirtualKeySecrets, getLiteLlmCredentials, bootstrap as prepareLiteLlm } from '@infra/service-litellm'
import { isRecord } from '@infra/service-openbao'
import authentikLiteLlmStack from '../../../environment/authentik/stacks/litellm/stack.json' with { type: 'json' }
import liteLlmGatewayStack from '../../../environment/litellm/stacks/gateway/stack.json' with { type: 'json' }
import { AUTHENTIK_URL, OPEN_BAO_URL } from './configs/urls.config'
import { BootstrapCancelledError } from './errors/BootstrapCancelled.error'
import { applyApprovedStackPlan } from './helpers/applyApprovedStackPlan'
import { startComposeService } from './helpers/startComposeService'

async function readGatewayResponse(ca: Buffer, path: string, timeout: number, masterKey?: string): Promise<unknown> {
  const headers: Record<string, string> = { Host: 'litellm.lan' }
  if (masterKey !== undefined) {
    headers.Authorization = `Bearer ${masterKey}`
  }
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    get({
      hostname: '127.0.0.1',
      port: 443,
      servername: 'litellm.lan',
      headers,
      path,
      ca,
      rejectUnauthorized: true,
      agent: false,
      signal: AbortSignal.timeout(timeout),
    }, resolve).once('error', reject)
  })
  if (response.statusCode !== 200) {
    response.destroy()
    return undefined
  }
  return json(response)
}

async function verifyLiteLlmGateway(ca: Buffer): Promise<void> {
  const deadline = performance.now() + 15_000
  do {
    const body = await readGatewayResponse(ca, '/health/readiness', 5_000).catch(() => undefined)
    if (isRecord(body) && body.status === 'healthy' && body.db === 'connected') {
      return
    }
    await delay(2_000)
  } while (performance.now() < deadline)

  throw new Error('LiteLLM did not report a healthy gateway and connected database through https://litellm.lan/health/readiness.')
}

async function startLiteLlm(
  state: OpenTofuStateOptions,
  vaultToken: string,
  authentikToken?: string,
): Promise<string> {
  const context = { rootDir: state.rootDir }
  await prepareLiteLlm(context)
  const credentials = await getLiteLlmCredentials(context, vaultToken)

  if (authentikToken !== undefined) {
    await initializeStack(authentikLiteLlmStack, state)
    await applyApprovedStackPlan('Authentik LiteLLM stack', authentikLiteLlmStack, state, {
      AUTHENTIK_URL,
      AUTHENTIK_TOKEN: authentikToken,
    }, {
      TF_VAR_litellm_oidc_client_secret: credentials.oidc_client_secret,
    })
  }

  const databasePassword = encodeURIComponent(credentials.postgres_password)
  await startComposeService(context, 'litellm', {
    reconcile: true,
    environment: {
      INFRA_LITELLM_POSTGRES_PASSWORD: credentials.postgres_password,
      INFRA_LITELLM_DATABASE_URL: `postgresql://litellm:${databasePassword}@litellm-db:5432/litellm`,
      INFRA_LITELLM_MASTER_KEY: credentials.master_key,
      INFRA_LITELLM_SALT_KEY: credentials.salt_key,
      INFRA_LITELLM_UI_USERNAME: credentials.ui_username,
      INFRA_LITELLM_UI_PASSWORD: credentials.ui_password,
      INFRA_LITELLM_OIDC_CLIENT_SECRET: credentials.oidc_client_secret,
    },
  })
  return credentials.master_key
}

async function readChatGptDeployments(configPath: string): Promise<ChatGptAuthDeployment[]> {
  const config: unknown = JSON.parse(await readFile(configPath, 'utf8'))
  if (!isRecord(config) || !isRecord(config.models)) {
    throw new Error('The LiteLLM gateway configuration must contain a models object.')
  }
  const deployments: ChatGptAuthDeployment[] = []
  for (const [name, deployment] of Object.entries(config.models)) {
    if (!isRecord(deployment) || deployment.chatgpt_auth_file == null) {
      continue
    }
    const { chatgpt_auth_file: authFile, chatgpt_plans: plans, chatgpt_account_id: accountId, order } = deployment
    if (deployment.provider !== 'chatgpt' || typeof authFile !== 'string'
      || (plans != null && (!Array.isArray(plans) || !plans.every(plan => typeof plan === 'string')))
      || (accountId != null && typeof accountId !== 'string')
      || (order != null && typeof order !== 'number')) {
      throw new Error('The LiteLLM gateway contains an invalid ChatGPT authorization configuration.')
    }
    deployments.push({
      name,
      authFile,
      plans: plans ?? undefined,
      accountId: accountId ?? undefined,
      order: order ?? undefined,
    })
  }
  return deployments
}

async function readRegisteredDeployments(ca: Buffer, masterKey: string): Promise<Map<string, Record<string, unknown>>> {
  const catalog = await readGatewayResponse(ca, '/model/info', 5_000, masterKey).catch(() => undefined)
  if (!isRecord(catalog) || !Array.isArray(catalog.data)) {
    throw new Error('LiteLLM did not return its deployment catalog.')
  }
  const registered = new Map<string, Record<string, unknown>>()
  for (const entry of catalog.data) {
    if (isRecord(entry) && isRecord(entry.model_info) && typeof entry.model_info.id === 'string') {
      registered.set(entry.model_info.id, entry)
    }
  }
  return registered
}

async function verifyLiteLlmDeployments(
  ca: Buffer,
  masterKey: string,
  state: OpenTofuStateOptions,
): Promise<void> {
  const output = await readStackOutput(liteLlmGatewayStack, state, 'gateway_deployments')
  if (!isRecord(output)) {
    throw new Error('OpenTofu returned an invalid LiteLLM deployment list.')
  }
  const deployments = Object.entries(output)
  if (deployments.length === 0) {
    return
  }
  const registered = await readRegisteredDeployments(ca, masterKey)
  const checkedAliases = new Map<string, boolean>()
  const unavailable: string[] = []
  for (const [name, deployment] of deployments) {
    if (!isRecord(deployment) || typeof deployment.id !== 'string' || typeof deployment.alias !== 'string') {
      throw new Error(`OpenTofu returned an invalid LiteLLM deployment for ${name}.`)
    }
    const entry = registered.get(deployment.id)
    const params = entry?.litellm_params
    // LiteLLM masks the auth file path in its management response.
    const expectsAuthFile = typeof deployment.auth_file === 'string'
    if (entry?.model_name !== deployment.alias || !isRecord(params)
      || (typeof params.chatgpt_auth_file === 'string') !== expectsAuthFile
      || (deployment.order !== null && params.order !== deployment.order)) {
      throw new Error(`The running LiteLLM deployment ${name} does not match its configured alias, authorization mode, or order.`)
    }
    const body = await readGatewayResponse(ca, `/health?model_id=${encodeURIComponent(deployment.id)}`, 30_000, masterKey)
      .catch(() => undefined)
    const ready = isRecord(body) && body.healthy_count === 1 && body.unhealthy_count === 0
    checkedAliases.set(deployment.alias, ready || checkedAliases.get(deployment.alias) === true)
    if (!ready) {
      unavailable.push(name)
    }
  }
  if ([
    ...checkedAliases.values(),
  ].includes(false)) {
    throw new Error(`LiteLLM found no healthy source for at least one model. Unavailable deployments: ${unavailable.join(', ')}.`)
  }
  if (unavailable.length > 0) {
    process.stderr.write(`LiteLLM has a healthy source for each configured model. Unavailable deployments: ${unavailable.join(', ')}.\n`)
  }
}

export async function configureLiteLlmGateway(
  state: OpenTofuStateOptions,
  vaultToken: string,
  {
    authentikToken,
    reauthorize,
  }: { authentikToken?: string, reauthorize?: string } = {},
): Promise<void> {
  const { rootDir } = state
  const configDir = join(rootDir, liteLlmGatewayStack.configDir)
  const ca = await readFile(join(rootDir, rootCaPemPath))
  const deployments = await readChatGptDeployments(join(configDir, 'gateway.auto.tfvars.json'))
  const masterKey = await startLiteLlm(state, vaultToken, authentikToken)
  await initializeStack(liteLlmGatewayStack, state)
  const addresses = await listStackResourceAddresses(liteLlmGatewayStack, state)
  const managedConsumers = new Set<string>()
  for (const address of addresses ?? []) {
    const consumer = /^litellm_key\.consumer\["([^"/]+)\/v\d+"\]$/.exec(address)?.[1]
    if (consumer !== undefined) {
      managedConsumers.add(consumer)
    }
  }
  await ensureLiteLlmVirtualKeySecrets({ rootDir }, vaultToken, join(configDir, 'keys.auto.tfvars.json'), managedConsumers)
  const authorize = async (): Promise<void> => {
    if (!await authorizeChatGptAccounts({ rootDir }, deployments, { reauthorize })) {
      throw new BootstrapCancelledError()
    }
  }
  const applied = await applyApprovedStackPlan('LiteLLM gateway stack', liteLlmGatewayStack, state, {
    VAULT_ADDR: OPEN_BAO_URL,
    VAULT_TOKEN: vaultToken,
  }, {}, authorize)
  if (!applied) {
    await authorize()
  }
  await verifyLiteLlmGateway(ca)
  await verifyLiteLlmDeployments(ca, masterKey, state)
}
