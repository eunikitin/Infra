import type { OperationContext } from '@infra/core'
import { execFile } from 'node:child_process'
import { isAbsolute, join } from 'node:path'
import process from 'node:process'
import { promisify } from 'node:util'

const executeFile = promisify(execFile)
export const serviceName = 'opentofu-state-postgres'

export async function queryPostgreSql(context: OperationContext, postgresPassword: string, query: string): Promise<boolean> {
  if (!isAbsolute(context.rootDir)) {
    throw new Error('opentofu-state health requires an absolute rootDir.')
  }
  if (!postgresPassword) {
    throw new Error('Set OPENTOFU_POSTGRESQL_PASSWORD to run the PostgreSQL health check independently.')
  }

  try {
    const { stdout } = await executeFile('docker', [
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
      '--env',
      'PGOPTIONS=-c default_transaction_read_only=on',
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
      '--tuples-only',
      '--no-align',
      '--command',
      query,
    ], {
      cwd: context.rootDir,
      windowsHide: true,
      timeout: 10_000,
      env: { ...process.env, PGPASSWORD: postgresPassword },
    })
    const result = stdout.trim()
    if (result === 't' || result === 'f') {
      return result === 't'
    }
  }
  catch (error) {
    if (error instanceof Error && 'stderr' in error && typeof error.stderr === 'string'
      && error.stderr.includes('password authentication failed')) {
      throw new Error('PostgreSQL rejected the supplied password.')
    }
  }

  throw new Error('Could not connect to PostgreSQL and execute the health check.')
}
