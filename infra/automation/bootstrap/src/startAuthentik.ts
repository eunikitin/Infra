import type { OperationContext } from '@infra/core'
import { join } from 'node:path'
import process from 'node:process'
import { isCancel, text } from '@clack/prompts'
import { rootCaPemPath } from '@infra/env-openbao'
import { getAuthentikCredentials, bootstrap as prepareAuthentik, verifyAdminToken } from '@infra/service-authentik'
import { BootstrapCancelledError } from './errors/BootstrapCancelled.error'
import { startComposeService } from './helpers/startComposeService'

export async function startAuthentik(context: OperationContext, vaultToken: string, environmentEmail?: string): Promise<string> {
  await prepareAuthentik(context)
  const credentials = await getAuthentikCredentials(context, vaultToken, async (defaultValue, validate) => {
    if (environmentEmail?.trim()) {
      return environmentEmail
    }

    const email = await text({
      message: 'Authentik admin email',
      placeholder: defaultValue,
      defaultValue,
      validate: value => validate(value || defaultValue),
      output: process.stderr,
    })
    if (isCancel(email)) {
      throw new BootstrapCancelledError()
    }
    return email
  })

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
