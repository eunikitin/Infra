import type { OperationContext } from '@infra/core'
import type { OpenTofuStateHealthResult } from '@infra/service-opentofu-state'
import { bootstrapOpenTofuState } from './services/openTofuState'

export interface BootstrapResult {
  openTofuState: 'healthy'
  stateEncryption: OpenTofuStateHealthResult
}

export async function bootstrap(
  context: OperationContext,
  postgresPassword: string,
  stateEncryptionPassphrase: string,
): Promise<BootstrapResult> {
  if (!postgresPassword || /[\0\r\n]/.test(postgresPassword)) {
    throw new Error('Enter a nonempty, single-line PostgreSQL password.')
  }

  const stateEncryption = await bootstrapOpenTofuState(context, postgresPassword, stateEncryptionPassphrase)
  return { openTofuState: 'healthy', stateEncryption }
}
