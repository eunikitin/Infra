import type { InfraService } from '@infra/core'
import { bootstrap } from './operations/bootstrap'

export { authentikCredentialsLocation, getAuthentikCredentials } from './lib/credentials'
export { initializeEmbeddedOutpostHost } from './lib/initializeEmbeddedOutpostHost'
export { verifyAdminToken } from './lib/verifyAdminToken'
export type { AuthentikBootstrapResult } from './operations/bootstrap'
export { bootstrap }

export const service = {
  name: 'authentik',
  operations: { bootstrap },
} satisfies InfraService
