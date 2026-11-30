import type { Extension } from '@infra/core'

export interface ScopeConfig {
  readonly name: string
}

export function scope(config: ScopeConfig): Extension<ScopeConfig> {
  return { name: 'verdaccio', type: 'scope', config }
}
