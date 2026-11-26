import type { OpenTofuStateOptions } from '@infra/opentofu'
import { join } from 'node:path'
import { initializeStack, listStackResourceAddresses } from '@infra/opentofu'
import { ensureLiteLlmVirtualKeySecrets, getLiteLlmCredentials, bootstrap as prepareLiteLlm } from '@infra/service-litellm'
import authentikLiteLlmStack from '../../../environment/authentik/stacks/litellm/stack.json' with { type: 'json' }
import liteLlmGatewayStack from '../../../environment/litellm/stacks/gateway/stack.json' with { type: 'json' }
import { AUTHENTIK_URL, OPEN_BAO_URL } from './configs/urls.config'
import { applyApprovedStackPlan } from './helpers/applyApprovedStackPlan'
import { startComposeService } from './helpers/startComposeService'

export async function startLiteLlm(
  state: OpenTofuStateOptions,
  vaultToken: string,
  authentikToken: string,
): Promise<void> {
  const context = { rootDir: state.rootDir }
  await prepareLiteLlm(context)
  const credentials = await getLiteLlmCredentials(context, vaultToken)

  await initializeStack(authentikLiteLlmStack, state)
  await applyApprovedStackPlan('Authentik LiteLLM stack', authentikLiteLlmStack, state, {
    AUTHENTIK_URL,
    AUTHENTIK_TOKEN: authentikToken,
  }, {
    TF_VAR_litellm_oidc_client_secret: credentials.oidc_client_secret,
  })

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
}

export async function configureLiteLlmGateway(
  state: OpenTofuStateOptions,
  vaultToken: string,
): Promise<void> {
  await initializeStack(liteLlmGatewayStack, state)
  const addresses = await listStackResourceAddresses(liteLlmGatewayStack, state)
  const managedConsumers = new Set<string>()
  for (const address of addresses ?? []) {
    const consumer = /^litellm_key\.consumer\["([^"/]+)\/v\d+"\]$/.exec(address)?.[1]
    if (consumer !== undefined) {
      managedConsumers.add(consumer)
    }
  }
  const keyConfigPath = join(state.rootDir, liteLlmGatewayStack.configDir, 'keys.auto.tfvars.json')
  await ensureLiteLlmVirtualKeySecrets({ rootDir: state.rootDir }, vaultToken, keyConfigPath, managedConsumers)
  await applyApprovedStackPlan('LiteLLM gateway stack', liteLlmGatewayStack, state, {
    VAULT_ADDR: OPEN_BAO_URL,
    VAULT_TOKEN: vaultToken,
  })
}
