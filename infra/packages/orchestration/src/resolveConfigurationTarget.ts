import type { ClusterCompositionEntry } from '@infra/cluster'
import type { CollectedExtension, ConfigurationApi, OperationContext } from '@infra/core'
import { isAbsolute } from 'node:path'
import { collectRequirements, collectServices } from '@infra/cluster'

export type OrchestrationContext = Pick<OperationContext, 'infrastructureRootPath' | 'logger' | 'signal'>

export interface ConfigurationTarget {
  readonly address: string
  readonly context: OperationContext
  readonly configuration: ConfigurationApi
  readonly extensions: readonly CollectedExtension[]
}

export function resolveConfigurationTarget(
  context: OrchestrationContext,
  composition: readonly ClusterCompositionEntry[],
  address: string,
): ConfigurationTarget | undefined {
  context.signal?.throwIfAborted()
  const clusters = composition.map(({ cluster }) => cluster)
  const instance = collectServices(clusters).get(address)
  if (!instance) {
    throw new Error(`Unknown service "${address}" in the composition.`)
  }

  const { configuration } = instance.service
  if (!configuration) {
    return undefined
  }

  const placement = composition.find(({ cluster }) => cluster.name === instance.cluster)
  if (!placement || !isAbsolute(placement.rootPath)) {
    throw new Error(`Cluster "${instance.cluster}" requires an absolute working root.`)
  }
  if (!isAbsolute(context.infrastructureRootPath)) {
    throw new Error('An absolute root is required for the shared infrastructure definitions.')
  }

  const extensions = collectRequirements(clusters).get(instance.address)
  if (!extensions) {
    throw new Error(`Missing requirements group for service "${instance.address}".`)
  }

  return {
    address: instance.address,
    context: {
      ...context,
      rootPath: placement.rootPath,
      serviceName: instance.service.name,
    },
    configuration,
    extensions,
  }
}
