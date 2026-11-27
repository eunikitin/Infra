import type { InfraService } from '@infra/core'
import { bootstrap } from './operations/bootstrap'

export { prepareVerdaccioCredentials } from './lib/credentials'
export type { VerdaccioBootstrapResult } from './operations/bootstrap'
export { bootstrap }

export const service = {
  name: 'verdaccio',
  operations: { bootstrap },
} satisfies InfraService
