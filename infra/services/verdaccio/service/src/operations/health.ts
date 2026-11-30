import type { OperationContext } from '@infra/core'
import { runDocker, runVerdaccioCompose } from '../lib/compose'

export interface VerdaccioContainerHealth {
  readonly id: string
  readonly status: string
  readonly healthcheck: 'none' | 'starting' | 'healthy' | 'unhealthy' | null
  readonly configSha256: string | null
  readonly composeHash: string | null
}

const inspectFormat = [
  '{',
  '"id":{{json .Id}},',
  '"status":{{json .State.Status}},',
  '"healthcheck":{{if .State.Health}}{{json .State.Health.Status}}{{else}}null{{end}},',
  '"configSha256":{{json (index .Config.Labels "infra.verdaccio.config-sha256")}},',
  '"composeHash":{{json (index .Config.Labels "com.docker.compose.config-hash")}}',
  '}',
].join('')

export async function health(context: OperationContext): Promise<readonly VerdaccioContainerHealth[]> {
  const containers = await runVerdaccioCompose(context, [
    'ps',
    '--all',
    '--quiet',
    'verdaccio',
  ])
  const ids = containers.trim().split(/\s+/u).filter(Boolean)
  if (ids.length === 0) {
    return []
  }

  const states = await runDocker(context, [
    'inspect',
    '--type',
    'container',
    '--format',
    inspectFormat,
    ...ids,
  ])
  return states.trim().split(/\r?\n/u).map(line => JSON.parse(line) as VerdaccioContainerHealth)
}
