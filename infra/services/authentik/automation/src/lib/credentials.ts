import type { OperationContext } from '@infra/core'
import { randomBytes } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { createSecret, readSecret } from '@infra/service-openbao'

const namespace = 'infra'
const secretMount = 'kv'
const secretName = 'authentik'
const secretPath = `${secretMount}/data/${secretName}`
const defaultAdminEmail = 'akadmin@authentik.lan'

export const authentikCredentialsLocation = `${namespace}/${secretMount}/${secretName}`
export const authentikPostgresDataDir = 'data/authentik/postgres'

interface AuthentikCredentials {
  email: string
  password: string
  token: string
  postgres_password: string
  secret_key: string
}

const fields = [
  'email',
  'password',
  'token',
  'postgres_password',
  'secret_key',
] as const

function isComplete(credentials: Record<string, unknown>): credentials is Record<string, unknown> & AuthentikCredentials {
  return fields.every((field) => {
    const value = credentials[field]
    return typeof value === 'string' && value.length > 0
  })
}

function validateCredentials(credentials: Record<string, unknown>): AuthentikCredentials {
  if (!isComplete(credentials)) {
    throw new Error(`OpenBao returned incomplete Authentik credentials at ${namespace}/${secretPath}.`)
  }
  return credentials
}

function validateAdminEmail(email: string): string | undefined {
  return /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(email.trim())
    ? undefined
    : 'Enter a valid email address.'
}

export async function getAuthentikCredentials(
  { rootDir }: OperationContext,
  vaultToken: string,
  email?: string | ((defaultValue: string, validate: typeof validateAdminEmail) => Promise<string>),
): Promise<AuthentikCredentials> {
  const vault = { rootDir, namespace, vaultToken }
  let credentials = await readSecret(vault, secretPath)
  if (!credentials && (await readdir(join(rootDir, authentikPostgresDataDir))).length > 0) {
    credentials = await readSecret(vault, secretPath)
    if (!credentials) {
      throw new Error('The Authentik PostgreSQL directory is nonempty and OpenBao has no Authentik credentials. Bootstrap requires an empty database directory or its matching OpenBao credentials.')
    }
  }
  if (credentials) {
    return validateCredentials(credentials)
  }

  const requestedEmail = typeof email === 'function'
    ? await email(defaultAdminEmail, validateAdminEmail)
    : email
  const adminEmail = requestedEmail?.trim() || defaultAdminEmail
  if (validateAdminEmail(adminEmail)) {
    throw new Error('Set AUTHENTIK_BOOTSTRAP_EMAIL to a valid email address.')
  }
  return validateCredentials(await createSecret(vault, secretPath, {
    email: adminEmail,
    password: randomBytes(32).toString('hex'),
    token: randomBytes(32).toString('hex'),
    postgres_password: randomBytes(32).toString('hex'),
    secret_key: randomBytes(48).toString('hex'),
  }))
}
