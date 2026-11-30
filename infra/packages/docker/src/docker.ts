import { execFile } from 'node:child_process'
import process from 'node:process'
import { promisify } from 'node:util'

const executeFile = promisify(execFile)

export interface DockerOptions {
  readonly cwd: string
  readonly signal?: AbortSignal
  readonly environment?: NodeJS.ProcessEnv
}

export interface ContainerInspection {
  readonly status: string
  readonly healthcheck: 'none' | 'starting' | 'healthy' | 'unhealthy' | null
  readonly labels: Readonly<Record<string, string>>
}

const inspectFormat = [
  '{',
  '"status":{{json .State.Status}},',
  '"healthcheck":{{if .State.Health}}{{json .State.Health.Status}}{{else}}null{{end}},',
  '"labels":{{if .Config.Labels}}{{json .Config.Labels}}{{else}}{}{{end}}',
  '}',
].join('')

export async function runDocker(
  args: readonly string[],
  { cwd, signal, environment }: DockerOptions,
): Promise<string> {
  const { stdout } = await executeFile('docker', args, {
    cwd,
    signal,
    windowsHide: true,
    env: {
      ...process.env,
      ...environment,
    },
  })
  return stdout
}

export async function inspectContainers(
  ids: readonly string[],
  options: DockerOptions,
): Promise<readonly ContainerInspection[]> {
  if (ids.length === 0) {
    return []
  }

  const states = await runDocker([
    'inspect',
    '--type',
    'container',
    '--format',
    inspectFormat,
    ...ids,
  ], options)
  return states.trim().split(/\r?\n/u).map(line => JSON.parse(line) as ContainerInspection)
}
