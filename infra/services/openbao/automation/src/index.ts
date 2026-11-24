import type { InfraService } from '@infra/core'
import { bootstrap } from './operations/bootstrap'

export { initializeVault } from './lib/bootstrap/initializeVault'
export { prepareRaftDataDir } from './lib/bootstrap/prepareRaftDataDir'
export type { OpenBaoBootstrapResult } from './operations/bootstrap'
export { bootstrap }

export const service = {
  name: 'openbao',
  operations: { bootstrap },
} satisfies InfraService
