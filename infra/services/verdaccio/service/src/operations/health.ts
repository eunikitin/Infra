import type { OperationContext } from '@infra/core'
import { inspectVerdaccio } from '../lib/compose'

export interface VerdaccioHealth {
  readonly running: boolean
  readonly ready: boolean
}

export async function health(context: OperationContext): Promise<VerdaccioHealth> {
  const { running, ready } = await inspectVerdaccio(context)
  return { running, ready }
}
