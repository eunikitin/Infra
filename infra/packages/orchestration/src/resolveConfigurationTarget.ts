import type { ClusterCompositionEntry } from '@infra/cluster'
import type { CollectedResource, ConfigurationApi, OperationContext } from '@infra/core'
import { isAbsolute } from 'node:path'
import { collectRequirements, collectServices } from '@infra/cluster'

export type OrchestrationContext = Pick<OperationContext, 'infrastructureRootPath' | 'logger' | 'signal'>

export interface ConfigurationTarget {
  readonly address: string
  readonly context: OperationContext
  readonly configuration: ConfigurationApi
  readonly resources: readonly CollectedResource[]
}

export function resolveConfigurationTarget(
  context: OrchestrationContext,
  composition: readonly ClusterCompositionEntry[],
  serviceAddress: string,
): ConfigurationTarget | undefined {
  context.signal?.throwIfAborted()
  const clusters = composition.map(({ cluster }) => cluster)
  const instance = collectServices(clusters).get(serviceAddress)
  if (!instance) {
    throw new Error(`Unknown service "${serviceAddress}" in the composition.`)
  }

  const { configuration } = instance.service
  if (!configuration) {
    return undefined
  }

  const placement = composition.find(({ cluster }) => cluster.name === instance.clusterName)
  if (!placement || !isAbsolute(placement.clusterRootPath)) {
    throw new Error(`Cluster "${instance.clusterName}" requires an absolute working root.`)
  }
  if (!isAbsolute(context.infrastructureRootPath)) {
    throw new Error('An absolute root is required for the shared infrastructure definitions.')
  }

  const resources = collectRequirements(clusters).get(instance.address)
  if (!resources) {
    throw new Error(`Missing requirements group for service "${instance.address}".`)
  }

  return {
    address: instance.address,
    context: {
      ...context,
      clusterRootPath: placement.clusterRootPath,
      serviceName: instance.service.name,
    },
    configuration,
    resources,
  }
}
