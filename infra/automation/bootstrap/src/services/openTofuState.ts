import type { OperationContext } from '@infra/core'
import type { OpenTofuStateHealthResult } from '@infra/service-opentofu-state'
import { health, bootstrap as prepareOpenTofuState } from '@infra/service-opentofu-state'
import { startComposeService } from './startComposeService'

export async function bootstrapOpenTofuState(
  context: OperationContext,
  postgresPassword: string,
  stateEncryptionPassphrase: string,
): Promise<OpenTofuStateHealthResult> {
  if (!postgresPassword || /[\0\r\n]/.test(postgresPassword)) {
    throw new Error('Enter a nonempty, single-line PostgreSQL password.')
  }

  await prepareOpenTofuState(context)
  await startComposeService(context, 'opentofu-state-postgres', {
    OPENTOFU_POSTGRESQL_PASSWORD: postgresPassword,
  })

  return health(context, postgresPassword, stateEncryptionPassphrase)
}
