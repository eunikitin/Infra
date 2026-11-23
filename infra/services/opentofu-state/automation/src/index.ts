import type { InfraService } from '@infra/core'
import { bootstrap } from './operations/bootstrap'
import { health } from './operations/health'

export type { OpenTofuStateHealthResult } from './lib/readEncryptedState'
export type { OpenTofuStateBootstrapResult } from './operations/bootstrap'
export { bootstrap, health }

export const service = {
  name: 'opentofu-state',
  operations: { bootstrap, health },
} satisfies InfraService
