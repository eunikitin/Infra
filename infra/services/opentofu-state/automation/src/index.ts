import type { InfraService } from '@infra/core'
import { bootstrap } from './operations/bootstrap'
import { health } from './operations/health'
import { reset } from './operations/reset'

export { checkConnection } from './lib/health/checkConnection'
export { checkEncryption } from './lib/health/checkEncryption'
export type { OpenTofuStateHealthResult } from './lib/readEncryptedState'
export type { OpenTofuStateBootstrapResult } from './operations/bootstrap'
export type { OpenTofuStateResetResult } from './operations/reset'
export { bootstrap, health, reset }

export const service = {
  name: 'opentofu-state',
  operations: { bootstrap, health, reset },
} satisfies InfraService
