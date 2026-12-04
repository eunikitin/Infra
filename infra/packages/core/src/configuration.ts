import type { ConfigurationChanges } from './compareConfiguration'
import type { OperationContext } from './context'
import type { ConfigurationChangeReaction } from './reactions'
import type { CollectedResource } from './resources'

export interface GenerateConfigurationOptions {
  readonly resources: readonly CollectedResource[]
}

export interface ConfigurationReactionOptions {
  readonly changes: ConfigurationChanges
}

export interface ConfigurationApi {
  readonly generate: (
    context: OperationContext,
    options: GenerateConfigurationOptions,
  ) => Promise<ReadonlyMap<string, string | Uint8Array>>

  /** Reports a reaction of type 'none' when the service needs no runtime action. */
  readonly getConfigurationChangeReaction: (
    context: OperationContext,
    options: ConfigurationReactionOptions,
  ) => Promise<ConfigurationChangeReaction>
}
