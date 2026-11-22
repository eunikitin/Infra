import type { OperationContext } from '@infra/core'
import { bootstrapOpenTofuState } from './services/openTofuState'

export interface BootstrapResult {
  openTofuState: 'healthy'
}

export async function bootstrap(context: OperationContext): Promise<BootstrapResult> {
  await bootstrapOpenTofuState(context)
  return { openTofuState: 'healthy' }
}
