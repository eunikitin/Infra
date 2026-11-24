import type { InfraService } from '@infra/core'
import { bootstrap } from './operations/bootstrap'
import { reset } from './operations/reset'

export { initializeVault } from './lib/bootstrap/initializeVault'
export { prepareRaftDataDir } from './lib/bootstrap/prepareRaftDataDir'
export { getVaultSealStatus, unsealVault } from './lib/bootstrap/unsealVault'
export type { VaultSealStatus } from './lib/bootstrap/unsealVault'
export type { OpenBaoBootstrapResult } from './operations/bootstrap'
export type { OpenBaoResetResult } from './operations/reset'
export { bootstrap, reset }

export const service = {
  name: 'openbao',
  operations: { bootstrap, reset },
} satisfies InfraService
