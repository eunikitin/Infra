import type { InfraService } from '@infra/core'
import { bootstrap } from './operations/bootstrap'

export { verifyAdminToken } from './lib/verifyAdminToken'
export type { AuthentikBootstrapResult } from './operations/bootstrap'
export { bootstrap }

export const service = {
  name: 'authentik',
  operations: { bootstrap },
} satisfies InfraService
