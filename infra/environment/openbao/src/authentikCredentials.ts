import type { BaoContext } from './bao'
import { Buffer } from 'node:buffer'
import { bao } from './bao'

const path = 'kv/data/authentik'

export interface AuthentikCredentials {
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

function isComplete(credentials: Partial<AuthentikCredentials>): credentials is AuthentikCredentials {
  return fields.every(field => typeof credentials[field] === 'string' && credentials[field].length > 0)
}

export async function readAuthentikCredentials(context: BaoContext): Promise<AuthentikCredentials | undefined> {
  const result = await bao(context, 'read-if-present', path) as { data?: { data?: Partial<AuthentikCredentials> } } | undefined
  if (result === undefined) {
    return undefined
  }
  const credentials = result?.data?.data
  if (!credentials || !isComplete(credentials)) {
    throw new Error(`OpenBao returned incomplete Authentik credentials at infra/${path}.`)
  }
  return credentials
}

export async function createAuthentikCredentials(context: BaoContext, credentials: AuthentikCredentials): Promise<AuthentikCredentials> {
  const input = Buffer.from(JSON.stringify({
    options: { cas: 0 },
    data: credentials,
  }))
  try {
    await bao(context, 'write', path, ['-'], input)
    return credentials
  }
  catch (error) {
    // A concurrent bootstrap may have created the secret first.
    const existing = await readAuthentikCredentials(context)
    if (existing) {
      return existing
    }
    throw error
  }
  finally {
    input.fill(0)
  }
}
