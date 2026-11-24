import type { InfraService } from '@infra/core'
import { bootstrap } from './operations/bootstrap'

export type { NginxBootstrapResult } from './operations/bootstrap'
export { bootstrap }

export const service = {
  name: 'nginx',
  operations: { bootstrap },
} satisfies InfraService
