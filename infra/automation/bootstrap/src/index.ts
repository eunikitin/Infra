import type { OperationContext } from '@infra/core'
import { initializeVault as openBaoInitializeVault, prepareRaftDataDir } from '@infra/service-openbao'
import { checkEncryption, checkConnection as openTofuCheckConnection, bootstrap as prepareOpenTofuState } from '@infra/service-opentofu-state'
import { startComposeService } from './services/startComposeService'

export interface BootstrapResult {
  // openTofuState: 'healthy'
  // stateEncryption: OpenTofuStateHealthResult
  // openBao: OpenBaoBootstrapResult['status']
}

export async function bootstrap(
  context: OperationContext,
  postgresPassword: string,
  stateEncryptionPassphrase: string,
): Promise<BootstrapResult> {
  // OpenTofu
  if (!postgresPassword || /[\0\r\n]/.test(postgresPassword)) {
    throw new Error('Enter a nonempty, single-line PostgreSQL password.')
  }

  await prepareOpenTofuState(context)

  await startComposeService(context, 'opentofu-state-postgres', {
    OPENTOFU_POSTGRESQL_PASSWORD: postgresPassword,
  })

  if (!await openTofuCheckConnection(context, postgresPassword))
    throw new Error('Could not connect to PostgreSQL for OpenTofu state.')

  // OpenBao
  await prepareRaftDataDir(context.rootDir)

  await startComposeService(context, 'openbao')

  await openBaoInitializeVault(context.rootDir)

  if (await checkEncryption(context, postgresPassword, stateEncryptionPassphrase) === 'empty')
    throw new Error('The OpenBao base stack has no stored OpenTofu state to verify.')

  return {} // { openTofuState: 'healthy', stateEncryption, openBao }
}
