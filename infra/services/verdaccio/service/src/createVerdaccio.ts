import type { ConfigurationApi, Service } from '@infra/core'
import { generate } from './configuration/generate'
import { getConfigurationChangeReaction } from './configuration/getConfigurationChangeReaction'

export interface VerdaccioOptions {
  readonly name: string
}

export function createVerdaccio(
  { name }: VerdaccioOptions,
): Service & { readonly configuration: ConfigurationApi } {
  return {
    kind: 'service',
    name,
    requires: [],
    configuration: { generate, getConfigurationChangeReaction },
  }
}
