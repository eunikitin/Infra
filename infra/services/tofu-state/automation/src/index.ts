import type { InfraService } from '@infra/core'
import { bootstrap } from './operations/bootstrap'

export type { TofuStateBootstrapResult } from './operations/bootstrap'
export { bootstrap }

export const service = {
  name: 'tofu-state',
  operations: { bootstrap },
} satisfies InfraService
