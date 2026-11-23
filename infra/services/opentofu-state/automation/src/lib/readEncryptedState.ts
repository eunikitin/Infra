import type { OperationContext } from '@infra/core'
import { execFile } from 'node:child_process'
import { access } from 'node:fs/promises'
import { join } from 'node:path'
import process from 'node:process'
import { promisify } from 'node:util'
import { serviceName } from './queryPostgreSql'
import { stateListFailure } from './stateListFailure'

const executeFile = promisify(execFile)
const openTofuImage = 'ghcr.io/opentofu/opentofu:1.13.9@sha256:f5aef7f2632b490e3c289a239d7974497d0583f3df6bfa35e8eb31a367ee5ec0'

export type OpenTofuStateHealthResult = 'verified' | 'empty'

export async function readEncryptedState(
  context: OperationContext,
  postgresPassword: string,
  passphrase: string,
): Promise<OpenTofuStateHealthResult> {
  const stackDir = join(context.rootDir, 'infra/environment/openbao/stacks/base')
  const dataDir = join(context.rootDir, 'data/iac/openbao/base-encrypted/.terraform')
  try {
    await access(join(dataDir, 'terraform.tfstate'))
  }
  catch {
    throw new Error('The OpenTofu stack must already be initialized in data/iac/openbao/base-encrypted.')
  }

  const network = `${process.env.COMPOSE_PROJECT_NAME || 'infra'}_opentofu-state`
  try {
    await executeFile('docker', [
      'run',
      '--rm',
      '--read-only',
      '--network',
      network,
      '--workdir',
      '/workspace',
      '--volume',
      `${stackDir}:/workspace:ro`,
      '--volume',
      `${dataDir}:/runtime:ro`,
      '--env',
      'TF_DATA_DIR=/runtime',
      '--env',
      'TF_WORKSPACE=default',
      '--env',
      'TF_INPUT=0',
      '--env',
      'TF_VAR_OPENTOFU_STATE_ENCRYPTION_PASSPHRASE',
      '--env',
      `PGHOST=${serviceName}`,
      '--env',
      'PGUSER=opentofu',
      '--env',
      'PGDATABASE=opentofu',
      '--env',
      'PGSSLMODE=disable',
      '--env',
      'PG_SKIP_SCHEMA_CREATION=true',
      '--env',
      'PG_SKIP_TABLE_CREATION=true',
      '--env',
      'PG_SKIP_INDEX_CREATION=true',
      '--env',
      'PGOPTIONS=-c default_transaction_read_only=on',
      '--env',
      'PGPASSWORD',
      openTofuImage,
      'state',
      'list',
      '-json',
    ], {
      cwd: context.rootDir,
      windowsHide: true,
      env: {
        ...process.env,
        PGPASSWORD: postgresPassword,
        TF_VAR_OPENTOFU_STATE_ENCRYPTION_PASSPHRASE: passphrase,
      },
    })
    return 'verified'
  }
  catch (error) {
    if (error instanceof Error && 'stdout' in error && typeof error.stdout === 'string') {
      const result = stateListFailure(error.stdout)
      if (result === 'empty') {
        return result
      }
      if (result === 'decryption-failed') {
        throw new Error('OpenTofu could not decrypt the stored state. Check the encryption passphrase.')
      }
    }

    throw new Error('OpenTofu could not read the state. Check the initialized stack and its PostgreSQL connection.')
  }
}
