import type { InfraService } from '@infra/core'

export { getLangfuseEnvironment } from './lib/credentials'

export const service = {
  name: 'langfuse',
  operations: {},
} satisfies InfraService
