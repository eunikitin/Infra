import type { Extension } from '@infra/core'

export interface ScopeConfig {
  readonly name: string
}

export function scope(config: ScopeConfig, name = 'verdaccio'): Extension<ScopeConfig> {
  return { name, type: 'scope', config }
}
