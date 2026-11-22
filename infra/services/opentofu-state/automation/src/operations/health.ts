import type { OperationContext } from '@infra/core'
import { execFile } from 'node:child_process'
import { isAbsolute, join } from 'node:path'
import process from 'node:process'
import { promisify } from 'node:util'

const executeFile = promisify(execFile)
const serviceName = 'opentofu-state-postgres'

export async function health(context: OperationContext, postgresPassword = process.env.INFRA_POSTGRES_PASSWORD): Promise<void> {
  if (!isAbsolute(context.rootDir)) {
    throw new Error('opentofu-state health requires an absolute rootDir.')
  }
  if (!postgresPassword) {
    throw new Error('Set INFRA_POSTGRES_PASSWORD to run the PostgreSQL health check independently.')
  }

  try {
    await executeFile('docker', [
      'compose',
      '-f',
      join(context.rootDir, 'infra/compose/compose.yaml'),
      'exec',
      '--no-tty',
      '--interactive=false',
      '--env',
      'PGPASSWORD',
      '--env',
      'PGREQUIREAUTH=scram-sha-256,md5,password',
      serviceName,
      'psql',
      '--no-psqlrc',
      '--no-password',
      '--host',
      serviceName,
      '--username',
      'opentofu',
      '--dbname',
      'opentofu',
      '--set=ON_ERROR_STOP=1',
      '--command',
      'SELECT 1',
    ], {
      cwd: context.rootDir,
      windowsHide: true,
      timeout: 10_000,
      env: { ...process.env, PGPASSWORD: postgresPassword },
    })
  }
  catch (error) {
    if (error instanceof Error && 'stderr' in error && typeof error.stderr === 'string'
      && error.stderr.includes('password authentication failed')) {
      throw new Error('PostgreSQL rejected the supplied password.')
    }

    throw new Error('Could not connect to PostgreSQL and execute the health check.')
  }
}
