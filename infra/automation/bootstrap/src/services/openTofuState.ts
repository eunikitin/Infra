import type { OperationContext } from '@infra/core'
import type { OpenTofuStateHealthResult } from '@infra/service-opentofu-state'
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import process from 'node:process'
import { promisify } from 'node:util'
import { health, bootstrap as prepareOpenTofuState } from '@infra/service-opentofu-state'

const executeFile = promisify(execFile)

export async function bootstrapOpenTofuState(
  context: OperationContext,
  postgresPassword: string,
  stateEncryptionPassphrase: string,
): Promise<OpenTofuStateHealthResult> {
  await prepareOpenTofuState(context)

  try {
    await executeFile('docker', [
      'compose',
      '-f',
      join(context.rootDir, 'infra/compose/compose.yaml'),
      'up',
      '--wait',
      '--no-deps',
      '--no-recreate',
      'opentofu-state-postgres',
    ], {
      cwd: context.rootDir,
      windowsHide: true,
      // Preserve existing containers outside the service configuration.
      env: {
        ...process.env,
        COMPOSE_REMOVE_ORPHANS: 'false',
        OPENTOFU_POSTGRESQL_PASSWORD: postgresPassword,
      },
    })
  }
  catch (error) {
    const code = typeof error === 'object' && error !== null && 'code' in error
      ? error.code
      : undefined
    const detail = typeof code === 'number' || (typeof code === 'string' && /^[A-Z][A-Z0-9_]*$/.test(code))
      ? ` (${code})`
      : ''
    throw new Error(`Could not start opentofu-state-postgres and wait for its health check${detail}.`)
  }

  return health(context, postgresPassword, stateEncryptionPassphrase)
}
