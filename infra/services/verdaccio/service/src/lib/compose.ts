import type { OperationContext } from '@infra/core'
import { execFile } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import process from 'node:process'
import { promisify } from 'node:util'
import { storageOwner, storagePath } from './storage'

const executeFile = promisify(execFile)

interface VerdaccioContainer {
  readonly status: string
  readonly healthcheck: 'none' | 'starting' | 'healthy' | 'unhealthy' | null
  readonly configSha256: string | null
  readonly composeHash: string | null
}

const inspectFormat = [
  '{',
  '"status":{{json .State.Status}},',
  '"healthcheck":{{if .State.Health}}{{json .State.Health.Status}}{{else}}null{{end}},',
  '"configSha256":{{json (index .Config.Labels "infra.verdaccio.config-sha256")}},',
  '"composeHash":{{json (index .Config.Labels "com.docker.compose.config-hash")}}',
  '}',
].join('')

export async function composeEnvironment(
  context: OperationContext,
  configSha256: string,
): Promise<NodeJS.ProcessEnv> {
  const environment: NodeJS.ProcessEnv = { INFRA_VERDACCIO_CONFIG_SHA256: configSha256 }
  if (process.platform !== 'win32') {
    const storage = await stat(storagePath(context)).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') {
        throw error
      }
      return undefined
    })
    if (storage) {
      const { uid, gid } = storageOwner(storage)
      environment.INFRA_VERDACCIO_USER = `${uid}:${gid}`
    }
  }
  return environment
}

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

export async function inspectVerdaccio(context: OperationContext): Promise<{
  readonly running: boolean
  readonly ready: boolean
  readonly containers: readonly VerdaccioContainer[]
}> {
  const containers = await runVerdaccioCompose(context, [
    'ps',
    '--all',
    '--quiet',
    'verdaccio',
  ])
  const ids = containers.trim().split(/\s+/u).filter(Boolean)
  if (ids.length === 0) {
    return { running: false, ready: false, containers: [] }
  }

  const states = await runDocker(context, [
    'inspect',
    '--type',
    'container',
    '--format',
    inspectFormat,
    ...ids,
  ])
  const observed = states.trim().split(/\r?\n/u).map(line => JSON.parse(line) as VerdaccioContainer)
  const running = observed.every(container => container.status === 'running')
  const ready = running && observed.every(container => container.healthcheck === 'healthy')
  return { running, ready, containers: observed }
}
