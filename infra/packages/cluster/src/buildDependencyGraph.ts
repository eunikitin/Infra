import type { CollectedResource } from '@infra/core'
import type { Cluster } from './cluster'
import { collectServices } from './collectServices'

export function buildDependencyGraph(
  clusters: readonly Cluster[],
  requirements: ReadonlyMap<string, readonly CollectedResource[]>,
): Map<string, Set<string>> {
  const services = collectServices(clusters)
  const graph = new Map<string, Set<string>>()
  for (const cluster of clusters) {
    for (const component of cluster.components) {
      graph.set(`${component.name}.${cluster.name}`, new Set<string>())
    }
  }

  for (const [recipient, group] of requirements) {
    if (!services.has(recipient)) {
      throw new Error(`Unknown service recipient "${recipient}".`)
    }

    for (const { componentName, clusterName } of group) {
      const componentAddress = `${componentName}.${clusterName}`
      const dependencies = graph.get(componentAddress)
      if (!dependencies) {
        throw new Error(`Unknown source component "${componentAddress}".`)
      }
      if (componentAddress !== recipient) {
        dependencies.add(recipient)
      }
    }
  }

  return graph
}
