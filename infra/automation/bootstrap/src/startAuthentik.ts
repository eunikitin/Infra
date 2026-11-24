import type { OperationContext } from '@infra/core'
import { randomBytes } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { createAuthentikCredentials, readAuthentikCredentials } from '@infra/env-openbao'
import { bootstrap as prepareAuthentik, verifyAdminToken } from '@infra/service-authentik'
import { startComposeService } from './helpers/startComposeService'

export async function startAuthentik(context: OperationContext, vaultToken: string, email?: string): Promise<string> {
  await prepareAuthentik(context)
  const vault = { rootDir: context.rootDir, vaultToken }
  let credentials = await readAuthentikCredentials(vault)
  if (!credentials && (await readdir(join(context.rootDir, 'data/authentik/postgres'))).length > 0) {
    credentials = await readAuthentikCredentials(vault)
    if (!credentials) {
      throw new Error('The Authentik PostgreSQL directory is nonempty and OpenBao has no Authentik credentials. Bootstrap requires an empty database directory or its matching OpenBao credentials.')
    }
  }
  if (!credentials) {
    const adminEmail = email?.trim() || 'akadmin@authentik.lan'
    if (!/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(adminEmail)) {
      throw new Error('Set AUTHENTIK_BOOTSTRAP_EMAIL to a valid email address.')
    }
    credentials = await createAuthentikCredentials(vault, {
      email: adminEmail,
      password: randomBytes(32).toString('hex'),
      token: randomBytes(32).toString('hex'),
      postgres_password: randomBytes(32).toString('hex'),
      secret_key: randomBytes(48).toString('hex'),
    })
  }

  const environment = {
    INFRA_AUTHENTIK_POSTGRES_PASSWORD: credentials.postgres_password,
    INFRA_AUTHENTIK_SECRET_KEY: credentials.secret_key,
    AUTHENTIK_BOOTSTRAP_EMAIL: credentials.email,
    AUTHENTIK_BOOTSTRAP_PASSWORD: credentials.password,
    AUTHENTIK_BOOTSTRAP_TOKEN: credentials.token,
  }
  await startComposeService(context, ['authentik', 'authentik-worker'], { environment, reconcile: true })
  await verifyAdminToken(context.rootDir, credentials.token)
  return credentials.token
}
