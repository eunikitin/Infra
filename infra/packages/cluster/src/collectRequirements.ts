import type { CollectedExtension } from '@infra/core'
import type { Cluster } from './cluster'
import { collectServices } from './collectServices'
import { resolveService } from './resolveService'

/** Collects requirements from the full composition of the management scope. */
export function collectRequirements(
  clusters: readonly Cluster[],
): Map<string, CollectedExtension[]> {
  const services = collectServices(clusters)
  const result = new Map<string, CollectedExtension[]>()
  for (const address of services.keys()) {
    result.set(address, [])
  }

  for (const { name: sourceCluster, components } of clusters) {
    for (const { name: source, requires } of components) {
      if (!Array.isArray(requires)) {
        throw new TypeError(`Invalid requirements for component "${source}.${sourceCluster}".`)
      }

      for (const extension of requires) {
        if (
          typeof extension !== 'object'
          || extension === null
          || typeof extension.type !== 'string'
          || !extension.type.trim()
          || !('config' in extension)
        ) {
          throw new TypeError(`Invalid extension from component "${source}.${sourceCluster}".`)
        }

        const { address } = resolveService(extension.name, sourceCluster, services)
        const group = result.get(address) ?? []
        group.push({ source, sourceCluster, extension })
        result.set(address, group)
      }
    }
  }

  return result
}
