import type { OperationContext } from '@infra/core'
import { getServiceHealth } from '../lib/compose'

export interface ActualState {
  readonly ready: boolean
  readonly configSha256: string | null
  readonly composeHash: string | null
}

export async function getActualState(context: OperationContext): Promise<ActualState> {
  const { ready, container } = await getServiceHealth(context)

  return {
    ready,
    configSha256: container?.labels['infra.verdaccio.config-sha256'] ?? null,
    composeHash: container?.labels['com.docker.compose.config-hash'] ?? null,
  }
}
