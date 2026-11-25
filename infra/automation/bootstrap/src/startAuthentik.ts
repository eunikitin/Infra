import type { OperationContext } from '@infra/core'
import { join } from 'node:path'
import { rootCaPemPath } from '@infra/env-openbao'
import { getAuthentikCredentials, bootstrap as prepareAuthentik, verifyAdminToken } from '@infra/service-authentik'
import { startComposeService } from './helpers/startComposeService'

export async function startAuthentik(context: OperationContext, vaultToken: string, email?: string): Promise<string> {
  await prepareAuthentik(context)
  const credentials = await getAuthentikCredentials(context, vaultToken, email)

  const environment = {
    INFRA_AUTHENTIK_POSTGRES_PASSWORD: credentials.postgres_password,
    INFRA_AUTHENTIK_SECRET_KEY: credentials.secret_key,
    AUTHENTIK_BOOTSTRAP_EMAIL: credentials.email,
    AUTHENTIK_BOOTSTRAP_PASSWORD: credentials.password,
    AUTHENTIK_BOOTSTRAP_TOKEN: credentials.token,
  }
  await startComposeService(context, ['authentik', 'authentik-worker'], { environment, reconcile: true })
  await verifyAdminToken(join(context.rootDir, rootCaPemPath), credentials.token)
  return credentials.token
}
