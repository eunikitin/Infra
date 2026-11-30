import type { OperationContext } from '@infra/core'
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import process from 'node:process'
import { promisify } from 'node:util'

const executeFile = promisify(execFile)

export async function runDocker(
  context: OperationContext,
  args: readonly string[],
  environment?: NodeJS.ProcessEnv,
): Promise<string> {
  const { stdout } = await executeFile('docker', args, {
    cwd: context.paths.root,
    signal: context.signal,
    windowsHide: true,
    env: {
      ...process.env,
      ...environment,
    },
  })
  return stdout
}

export function runVerdaccioCompose(
  context: OperationContext,
  args: readonly string[],
  environment?: NodeJS.ProcessEnv,
): Promise<string> {
  return runDocker(context, [
    'compose',
    '--profile',
    'verdaccio',
    '-f',
    join(context.paths.root, 'infra/compose/compose.yaml'),
    ...args,
  ], {
    ...environment,
    COMPOSE_REMOVE_ORPHANS: 'false',
  })
}
