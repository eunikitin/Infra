import type { OpenTofuStateOptions } from '@infra/opentofu'
import process from 'node:process'
import { initializeStack, listStackResourceAddresses } from '@infra/opentofu'
import { getAuthentikCredentials } from '@infra/service-authentik'
import { configureLangfuseProjects, getLangfuseEnvironment, getLangfuseOidcClientSecret } from '@infra/service-langfuse'
import authentikLangfuseStack from '../../../environment/authentik/stacks/langfuse/stack.json' with { type: 'json' }
import { AUTHENTIK_URL } from './configs/urls.config'
import { applyApprovedStackPlan } from './helpers/applyApprovedStackPlan'
import { startComposeService } from './helpers/startComposeService'

export async function startLangfuse(
  state: OpenTofuStateOptions,
  vaultToken: string,
  { authentikToken }: { authentikToken?: string } = {},
): Promise<void> {
  await initializeStack(authentikLangfuseStack, state)
  const addresses = await listStackResourceAddresses(authentikLangfuseStack, state)
  const clientSecret = await getLangfuseOidcClientSecret(state, vaultToken, !addresses?.includes('restful_resource.langfuse'))
  const token = authentikToken ?? (await getAuthentikCredentials(state, vaultToken)).token
  await applyApprovedStackPlan('Authentik Langfuse stack', authentikLangfuseStack, state, {
    TF_VAR_authentik_url: AUTHENTIK_URL,
    TF_VAR_authentik_token: token,
    TF_VAR_langfuse_oidc_client_secret: clientSecret,
  })

  const environment = await getLangfuseEnvironment(state, vaultToken)
  const runtime = { ...environment, INFRA_LANGFUSE_OIDC_CLIENT_SECRET: clientSecret }
  await startComposeService(state, ['langfuse-web', 'langfuse-worker'], {
    reconcile: true,
    environment: runtime,
  })
  await startComposeService(state, 'nginx', { reconcile: true })
  await configureLangfuseProjects(state, vaultToken, runtime)
  process.stdout.write('Langfuse web and worker are ready at https://langfuse.lan/.\n')
}
