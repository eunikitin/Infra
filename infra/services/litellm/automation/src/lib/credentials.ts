import type { OperationContext } from '@infra/core'
import { randomBytes } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { createSecret, readSecret } from '@infra/service-openbao'
import { liteLlmPostgresDataDir } from '../operations/bootstrap'

const masterKeyPath = 'kv/data/litellm/master-key'
const runtimePath = 'kv/data/litellm/runtime'

interface RuntimeCredentials {
  postgres_password: string
  salt_key: string
  ui_username: string
  ui_password: string
  oidc_client_secret: string
}

function credential(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.trim() === '' || /[\0\r\n]/.test(value)) {
    throw new Error(`Missing or invalid LiteLLM credential: ${name}.`)
  }
  return value
}

function readRuntime(row: Record<string, unknown>): RuntimeCredentials {
  return {
    postgres_password: credential(row.postgres_password, 'postgres_password'),
    salt_key: credential(row.salt_key, 'salt_key'),
    ui_username: credential(row.ui_username, 'ui_username'),
    ui_password: credential(row.ui_password, 'ui_password'),
    oidc_client_secret: credential(row.oidc_client_secret, 'oidc_client_secret'),
  }
}

export async function getLiteLlmCredentials(
  { rootDir }: OperationContext,
  vaultToken: string,
): Promise<RuntimeCredentials & { master_key: string }> {
  const vault = { rootDir, namespace: 'infra', vaultToken }
  let runtime = await readSecret(vault, runtimePath)

  if (!runtime && (await readdir(join(rootDir, liteLlmPostgresDataDir))).some(name => name !== '.gitkeep')) {
    runtime = await readSecret(vault, runtimePath)
    if (!runtime) {
      throw new Error('The LiteLLM PostgreSQL directory contains data. Restore the matching runtime credentials in OpenBao before bootstrap.')
    }
  }

  let master = await readSecret(vault, masterKeyPath)
  if (!runtime && !master) {
    master = await createSecret(vault, masterKeyPath, {
      value: `sk-${randomBytes(32).toString('hex')}`,
    })
  }
  const masterKey = credential(master?.value, 'master key in OpenBao')

  runtime ??= await createSecret(vault, runtimePath, {
    postgres_password: randomBytes(32).toString('hex'),
    salt_key: `sk-${randomBytes(32).toString('hex')}`,
    ui_username: 'admin',
    ui_password: randomBytes(32).toString('hex'),
    oidc_client_secret: randomBytes(32).toString('hex'),
  })

  return {
    ...readRuntime(runtime),
    master_key: masterKey,
  }
}
