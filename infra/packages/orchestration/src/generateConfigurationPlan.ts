import type { ClusterCompositionEntry } from '@infra/cluster'
import type { ConfigurationApi, ConfigurationChangeReaction, ConfigurationChanges, OperationContext } from '@infra/core'
import type { ConfigurationTarget, OrchestrationContext } from './resolveConfigurationTarget'
import { compareConfiguration, resolveServicePaths } from '@infra/core'
import { resolveConfigurationTarget } from './resolveConfigurationTarget'

export interface ConfigurationPlan {
  readonly address: string
  readonly context: OperationContext
  readonly configuration: ConfigurationApi
  readonly files: ReadonlyMap<string, string | Uint8Array>
  readonly changes: ConfigurationChanges
  readonly reaction: ConfigurationChangeReaction
}

/** Prepares a plan from the full management composition for a fully qualified service address. */
export async function generateConfigurationPlan(
  context: OrchestrationContext,
  composition: readonly ClusterCompositionEntry[],
  serviceAddress: string,
): Promise<ConfigurationPlan | undefined> {
  const target = resolveConfigurationTarget(context, composition, serviceAddress)
  if (target) {
    return prepareConfigurationPlan(target)
  }
}

export async function prepareConfigurationPlan(
  { address, context, configuration, resources }: ConfigurationTarget,
): Promise<ConfigurationPlan> {
  const files = await configuration.generate(context, { resources })
  const { getEnvironmentPath } = resolveServicePaths(context.serviceName)
  const changes = await compareConfiguration(getEnvironmentPath(context.clusterRootPath), files, context.signal)
  const reaction = await configuration.getConfigurationChangeReaction(context, { changes })

  return {
    address,
    context,
    configuration,
    files,
    changes,
    reaction,
  }
}
