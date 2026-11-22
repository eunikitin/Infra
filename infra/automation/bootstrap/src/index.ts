import type { OperationContext } from '@infra/core'
import { bootstrapOpenTofuState } from './services/openTofuState'

export interface BootstrapResult {
  openTofuState: 'healthy'
}

export async function bootstrap(context: OperationContext, postgresPassword: string): Promise<BootstrapResult> {
  if (!postgresPassword || /[\0\r\n]/.test(postgresPassword)) {
    throw new Error('Enter a nonempty, single-line PostgreSQL password.')
  }

  await bootstrapOpenTofuState(context, postgresPassword)
  return { openTofuState: 'healthy' }
}
