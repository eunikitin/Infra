import type { OpenTofuStateOptions } from '@infra/opentofu'
import type { LangfuseProjectKeys } from '@infra/service-langfuse'
import type { ChatGptAuthDeployment } from '@infra/service-litellm'
import type { Buffer } from 'node:buffer'
import type { IncomingMessage } from 'node:http'
import { randomUUID } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { get } from 'node:https'
import { join } from 'node:path'
import process from 'node:process'
import { json } from 'node:stream/consumers'
import { setTimeout as delay } from 'node:timers/promises'
import { rootCaPemPath } from '@infra/env-openbao'
import { initializeStack, listStackResourceAddresses, readStackOutput } from '@infra/opentofu'
import { getLangfuseProjectKeys } from '@infra/service-langfuse'
import { authorizeChatGptAccounts, ensureLiteLlmVirtualKeySecrets, getLiteLlmCredentials, bootstrap as prepareLiteLlm } from '@infra/service-litellm'
import { isRecord } from '@infra/service-openbao'
import authentikLiteLlmStack from '../../../environment/authentik/stacks/litellm/stack.json' with { type: 'json' }
import liteLlmGatewayStack from '../../../environment/litellm/stacks/gateway/stack.json' with { type: 'json' }
import { AUTHENTIK_URL, OPEN_BAO_URL } from './configs/urls.config'
import { BootstrapCancelledError } from './errors/BootstrapCancelled.error'
import { applyApprovedStackPlan } from './helpers/applyApprovedStackPlan'
import { startComposeService } from './helpers/startComposeService'
import { startLangfuse } from './startLangfuse'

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
  projectKeys: LangfuseProjectKeys,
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
      INFRA_LANGFUSE_PROJECT_PUBLIC_KEY: projectKeys.publicKey,
      INFRA_LANGFUSE_PROJECT_SECRET_KEY: projectKeys.secretKey,
    },
  })
  return credentials.master_key
}

async function readChatGptAccounts(configPath: string): Promise<ChatGptAuthDeployment[]> {
  const config: unknown = JSON.parse(await readFile(configPath, 'utf8'))
  if (!isRecord(config) || !isRecord(config.models) || !isRecord(config.sources)) {
    throw new Error('The LiteLLM gateway configuration must contain models and sources objects.')
  }
  const names = new Set(Object.values(config.models).flatMap(model => isRecord(model) && isRecord(model.deployments)
    ? Object.keys(model.deployments)
    : []))
  const accounts: ChatGptAuthDeployment[] = []
  for (const name of names) {
    const source = config.sources[name]
    if (!Object.hasOwn(config.sources, name) || !isRecord(source)) {
      throw new TypeError(`Invalid LiteLLM source ${name}.`)
    }
    const { chatgpt_oauth: oauth, priority } = source
    if (oauth == null) {
      continue
    }
    if (!isRecord(oauth)) {
      throw new TypeError(`Invalid ChatGPT authorization configuration for ${name}.`)
    }
    const { auth_file: authFile, plans, account_id: accountId } = oauth
    if (typeof authFile !== 'string' || !Array.isArray(plans) || !plans.every(plan => typeof plan === 'string')
      || (accountId != null && typeof accountId !== 'string')
      || typeof priority !== 'number' || !Number.isInteger(priority) || priority < 1) {
      throw new TypeError(`Invalid ChatGPT authorization configuration for ${name}.`)
    }
    accounts.push({
      name,
      authFile,
      plans,
      accountId: accountId ?? undefined,
      order: priority,
    })
  }
  return accounts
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

async function verifyRoutingGroups(
  ca: Buffer,
  masterKey: string,
  expected: ReadonlyMap<string, ReadonlyMap<string, number>>,
): Promise<void> {
  const response = await readGatewayResponse(ca, '/router/settings', 5_000, masterKey)
  const settings = isRecord(response) && response.current_values
  const groups = isRecord(settings) && settings.routing_groups
  if (!Array.isArray(groups) || groups.length !== expected.size) {
    throw new Error('LiteLLM did not register the configured set of routing groups.')
  }
  const aliases = isRecord(settings) && settings.model_group_alias
  if (isRecord(aliases) && Object.keys(aliases).length > 0) {
    throw new Error('LiteLLM has unexpected model aliases.')
  }
  const remaining = new Map(expected)
  for (const group of groups) {
    const name = isRecord(group) && group.group_name
    const members = typeof name === 'string'
      ? remaining.get(name)
      : undefined
    if (!isRecord(group) || typeof name !== 'string' || !members || group.routing_strategy !== 'priority'
      || !Array.isArray(group.models) || group.models.length !== members.size || new Set(group.models).size !== members.size
      || !isRecord(group.model_priorities) || Object.keys(group.model_priorities).length !== members.size) {
      throw new Error('LiteLLM returned an unexpected priority routing group.')
    }
    const priorities = group.model_priorities
    if (!group.models.every(model => typeof model === 'string' && members.has(model) && priorities[model] === members.get(model))) {
      throw new Error(`LiteLLM routing group ${name} has unexpected members or priorities.`)
    }
    remaining.delete(name)
  }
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
  const registered = await readRegisteredDeployments(ca, masterKey)
  if (registered.size !== deployments.length) {
    throw new Error('LiteLLM has deployments outside the configured gateway catalog.')
  }
  const groups = new Map<string, Map<string, number>>()
  const toCheck: { id: string, name: string, group: string }[] = []
  for (const [address, deployment] of deployments) {
    if (!isRecord(deployment) || typeof deployment.id !== 'string' || typeof deployment.name !== 'string'
      || typeof deployment.group !== 'string' || typeof deployment.priority !== 'number') {
      throw new Error(`OpenTofu returned an invalid LiteLLM deployment for ${address}.`)
    }
    const { id, name, group, priority } = deployment
    const entry = registered.get(id)
    const params = entry?.litellm_params
    const info = entry?.model_info
    // LiteLLM masks the auth file path in its management response.
    const expectsAuthFile = typeof deployment.auth_file === 'string'
    if (entry?.model_name !== name || !isRecord(params) || params.model !== deployment.upstream
      || (typeof params.chatgpt_auth_file === 'string') !== expectsAuthFile || params.order != null || params.reasoning_effort != null
      || !isRecord(info) || info.description !== deployment.description || info.reasoning_effort_levels != null) {
      throw new Error(`The running LiteLLM deployment ${name} does not match the gateway catalog.`)
    }
    const members = groups.get(group) ?? new Map<string, number>()
    members.set(name, priority)
    groups.set(group, members)
    toCheck.push({ id, name, group })
  }
  await verifyRoutingGroups(ca, masterKey, groups)

  const healthyGroups = new Set<string>()
  const unavailable: string[] = []
  for (const { id, name, group } of toCheck) {
    const body = await readGatewayResponse(ca, `/health?model_id=${encodeURIComponent(id)}`, 30_000, masterKey)
      .catch(() => undefined)
    if (isRecord(body) && body.healthy_count === 1 && body.unhealthy_count === 0) {
      healthyGroups.add(group)
    }
    else {
      unavailable.push(name)
    }
  }
  if (healthyGroups.size !== groups.size) {
    throw new Error(`LiteLLM found no healthy source for at least one model. Unavailable deployments: ${unavailable.join(', ')}.`)
  }
  if (unavailable.length > 0) {
    process.stderr.write(`LiteLLM has a healthy source for each configured model. Unavailable deployments: ${unavailable.join(', ')}.\n`)
  }
}

async function publishCodexCatalog(state: OpenTofuStateOptions): Promise<void> {
  const catalog = await readStackOutput(liteLlmGatewayStack, state, 'codex_model_catalog')
  if (!isRecord(catalog) || !Array.isArray(catalog.models)) {
    throw new Error('OpenTofu did not return a Codex model catalog.')
  }
  const path = join(state.rootDir, 'data/litellm/codex-models.json')
  const contents = `${JSON.stringify({ models: catalog.models }, null, 2)}\n`
  const previous = await readFile(path, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') {
      throw error
    }
    return undefined
  })
  if (previous === contents) {
    return
  }
  const temporary = `${path}.${randomUUID()}`
  try {
    await writeFile(temporary, contents, { flag: 'wx' })
    await rename(temporary, path)
  }
  finally {
    await rm(temporary, { force: true })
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
  const accounts = await readChatGptAccounts(join(configDir, 'gateway.auto.tfvars.json'))
  const projectKeys = await getLangfuseProjectKeys(state, vaultToken, true)
  if (!projectKeys) {
    throw new Error('Could not initialize Langfuse project keys for LiteLLM.')
  }
  await startLangfuse(state, vaultToken, { authentikToken, projectKeys })
  const masterKey = await startLiteLlm(state, vaultToken, projectKeys, authentikToken)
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
    if (!await authorizeChatGptAccounts({ rootDir }, accounts, { reauthorize })) {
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
  await publishCodexCatalog(state)
}
