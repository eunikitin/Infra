import type { OpenTofuStateOptions } from '@infra/opentofu'
import { initializeStack } from '@infra/opentofu'
import { getLiteLlmCredentials, bootstrap as prepareLiteLlm } from '@infra/service-litellm'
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

  await initializeStack(liteLlmGatewayStack, state)
  await applyApprovedStackPlan('LiteLLM gateway stack', liteLlmGatewayStack, state, {
    VAULT_ADDR: OPEN_BAO_URL,
    VAULT_TOKEN: vaultToken,
  })
}
