import type { CollectedExtension } from '@infra/core'
import type { Cluster } from './cluster'
import { collectServices } from './collectServices'

export function buildDependencyGraph(
  clusters: readonly Cluster[],
  requirements: ReadonlyMap<string, readonly CollectedExtension[]>,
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

    for (const { source, sourceCluster } of group) {
      const sourceAddress = `${source}.${sourceCluster}`
      const dependencies = graph.get(sourceAddress)
      if (!dependencies) {
        throw new Error(`Unknown source component "${sourceAddress}".`)
      }
      if (sourceAddress !== recipient) {
        dependencies.add(recipient)
      }
    }
  }

  return graph
}
