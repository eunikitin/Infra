import type { Resource } from '@infra/core'

export interface ScopeConfig {
  readonly name: string
}

export function scope(config: ScopeConfig, serviceAddress = 'verdaccio'): Resource<ScopeConfig> {
  return { serviceAddress, type: 'scope', config }
}
