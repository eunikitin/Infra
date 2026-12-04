import type { ConfigurationChanges } from './compareConfiguration'
import type { OperationContext } from './context'
import type { CollectedExtension } from './extensions'
import type { ConfigurationChangeReaction } from './reactions'

export interface GenerateConfigurationOptions {
  readonly extensions: readonly CollectedExtension[]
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
