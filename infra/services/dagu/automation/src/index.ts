import type { InfraService } from '@infra/core'
import { bootstrap } from './operations/bootstrap'

export type { DaguBootstrapResult } from './operations/bootstrap'
export { bootstrap }

export const service = {
  name: 'dagu',
  operations: { bootstrap },
} satisfies InfraService
