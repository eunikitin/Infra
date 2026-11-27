import type { InfraService } from '@infra/core'

export { getLangfuseEnvironment, getLangfuseOidcClientSecret } from './lib/credentials'
export { configureLangfuseProjects, readLangfuseIngestionProjects } from './lib/projects'

export const service = {
  name: 'langfuse',
  operations: {},
} satisfies InfraService
