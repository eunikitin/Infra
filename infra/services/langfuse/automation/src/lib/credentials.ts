import type { OperationContext } from '@infra/core'
import { execFile } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { createSecret, isRecord, readSecret } from '@infra/service-openbao'

const executeFile = promisify(execFile)
const runtimePath = 'kv/data/langfuse/runtime'
const oidcPath = 'kv/data/langfuse/oidc'
const projectKeysPath = 'kv/data/langfuse/litellm'

export interface LangfuseProjectKeys {
  publicKey: string
  secretKey: string
}

function credential(data: Record<string, unknown>, name: string, format?: RegExp): string {
  const value = data[name]
  if (typeof value !== 'string' || value.trim() === '' || /[\0\r\n]/.test(value) || (format && !format.test(value))) {
    throw new Error(`Missing or invalid Langfuse credential in OpenBao: ${name}.`)
  }
  return value
}

function generateSecret(): string {
  return randomBytes(32).toString('hex')
}

async function hasLangfuseVolumes({ rootDir }: OperationContext): Promise<boolean> {
  try {
    const options = { cwd: rootDir, windowsHide: true }
    const { stdout: compose } = await executeFile('docker', [
      'compose',
      '-f',
      join(rootDir, 'infra/compose/compose.yaml'),
      'config',
      '--no-interpolate',
      '--no-env-resolution',
      '--format',
      'json',
    ], options)
    const project: unknown = JSON.parse(compose)
    if (!isRecord(project) || typeof project.name !== 'string' || project.name === '') {
      throw new Error('Missing Compose project name.')
    }
    const { stdout } = await executeFile('docker', [
      'volume',
      'ls',
      '--filter',
      `label=com.docker.compose.project=${project.name}`,
      '--format',
      '{{.Label "com.docker.compose.volume"}}',
    ], options)
    return stdout.split(/\r?\n/).some(label => label.startsWith('langfuse-'))
  }
  catch {
    throw new Error('Could not check Docker volumes before initializing Langfuse credentials.')
  }
}

export async function getLangfuseEnvironment(
  context: OperationContext,
  vaultToken: string,
): Promise<NodeJS.ProcessEnv> {
  const vault = { ...context, namespace: 'infra', vaultToken }
  let runtime = await readSecret(vault, runtimePath)

  if (!runtime && await hasLangfuseVolumes(context)) {
    // A concurrent bootstrap may have created the credentials before starting Compose.
    runtime = await readSecret(vault, runtimePath)
    if (!runtime) {
      throw new Error('Langfuse data volumes exist. Restore the matching credentials at infra/kv/langfuse/runtime in OpenBao before bootstrap.')
    }
  }

  runtime ??= await createSecret(vault, runtimePath, {
    postgres_password: generateSecret(),
    clickhouse_password: generateSecret(),
    valkey_password: generateSecret(),
    s3_secret_access_key: randomBytes(20).toString('hex'),
    salt: generateSecret(),
    encryption_key: generateSecret(),
    nextauth_secret: generateSecret(),
  })
  const postgresPassword = credential(runtime, 'postgres_password')
  return {
    INFRA_LANGFUSE_POSTGRES_PASSWORD: postgresPassword,
    INFRA_LANGFUSE_DATABASE_URL: `postgresql://langfuse:${encodeURIComponent(postgresPassword)}@langfuse-postgres:5432/langfuse`,
    INFRA_LANGFUSE_CLICKHOUSE_PASSWORD: credential(runtime, 'clickhouse_password'),
    INFRA_LANGFUSE_VALKEY_PASSWORD: credential(runtime, 'valkey_password'),
    INFRA_LANGFUSE_S3_SECRET_ACCESS_KEY: credential(runtime, 's3_secret_access_key'),
    INFRA_LANGFUSE_SALT: credential(runtime, 'salt'),
    INFRA_LANGFUSE_ENCRYPTION_KEY: credential(runtime, 'encryption_key', /^[\da-f]{64}$/i),
    INFRA_LANGFUSE_NEXTAUTH_SECRET: credential(runtime, 'nextauth_secret'),
  }
}

export async function getLangfuseOidcClientSecret(
  context: OperationContext,
  vaultToken: string,
  initialize: boolean,
): Promise<string> {
  const vault = { ...context, namespace: 'infra', vaultToken }
  const existing = await readSecret(vault, oidcPath)
  if (!existing && !initialize) {
    throw new Error('Restore the existing Langfuse OIDC client secret at infra/kv/langfuse/oidc in OpenBao.')
  }
  return credential(existing ?? await createSecret(vault, oidcPath, {
    client_secret: generateSecret(),
  }), 'client_secret')
}

export async function getLangfuseProjectKeys(
  context: OperationContext,
  vaultToken: string,
  initialize = false,
): Promise<LangfuseProjectKeys | undefined> {
  const vault = { ...context, namespace: 'infra', vaultToken }
  let record = await readSecret(vault, projectKeysPath)
  if (!record && initialize) {
    record = await createSecret(vault, projectKeysPath, {
      public_key: `pk-lf-${randomUUID()}`,
      secret_key: `sk-lf-${randomUUID()}`,
    })
  }
  if (record) {
    return {
      publicKey: credential(record, 'public_key', /^pk-lf-\S+$/),
      secretKey: credential(record, 'secret_key', /^sk-lf-\S+$/),
    }
  }
}
