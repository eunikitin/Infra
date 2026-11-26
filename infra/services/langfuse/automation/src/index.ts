import type { InfraService } from '@infra/core'

export { getLangfuseEnvironment, getLangfuseOidcClientSecret, getLangfuseProjectKeys } from './lib/credentials'
export type { LangfuseProjectKeys } from './lib/credentials'

export const service = {
  name: 'langfuse',
  operations: {},
} satisfies InfraService
