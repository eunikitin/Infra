import type { BootstrapOperation } from '@infra/core'
import type { VaultInitializationStatus } from '../lib/bootstrap/initializeVault'
import { initializeVault } from '../lib/bootstrap/initializeVault'

export interface OpenBaoBootstrapResult {
  service: 'openbao'
  status: VaultInitializationStatus
}

export const bootstrap: BootstrapOperation<OpenBaoBootstrapResult> = async ({ rootDir }) => {
  const status = await initializeVault(rootDir)
  return { service: 'openbao', status }
}
