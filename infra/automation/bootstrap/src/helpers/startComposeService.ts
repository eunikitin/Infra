import type { OperationContext } from '@infra/core'
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import process from 'node:process'
import { promisify } from 'node:util'

const executeFile = promisify(execFile)

export async function startComposeService(
  context: OperationContext,
  service: string | string[],
  { environment, reconcile = false }: { environment?: NodeJS.ProcessEnv, reconcile?: boolean } = {},
): Promise<void> {
  const services = [service].flat()
  try {
    await executeFile('docker', [
      'compose',
      '-f',
      join(context.rootDir, 'infra/compose/compose.yaml'),
      'up',
      '--wait',
      ...(reconcile
        ? []
        : ['--no-deps', '--no-recreate']),
      ...services,
    ], {
      cwd: context.rootDir,
      windowsHide: true,
      env: {
        ...process.env,
        ...environment,
        COMPOSE_REMOVE_ORPHANS: 'false',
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
    throw new Error(`Could not start ${services.join(', ')} and wait for health checks${detail}.`)
  }
}
