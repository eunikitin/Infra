import type { InfraService } from '@infra/core'
import { bootstrap } from './operations/bootstrap'
import { reset } from './operations/reset'

export { initializeVault } from './lib/bootstrap/initializeVault'
export { prepareRaftDataDir } from './lib/bootstrap/prepareRaftDataDir'
export { getVaultSealStatus, unsealVault } from './lib/bootstrap/unsealVault'
export type { VaultSealStatus } from './lib/bootstrap/unsealVault'
export { bao } from './lib/client/bao'
export type { BaoContext } from './lib/client/bao'
export { isRecord, resultData } from './lib/client/resultData'
export { createSecret } from './lib/kv/createSecret'
export { readSecret } from './lib/kv/readSecret'
export type { OpenBaoBootstrapResult } from './operations/bootstrap'
export type { OpenBaoResetResult } from './operations/reset'
export { bootstrap, reset }

export const service = {
  name: 'openbao',
  operations: { bootstrap, reset },
} satisfies InfraService
