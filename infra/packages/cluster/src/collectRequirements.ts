import type { CollectedResource } from '@infra/core'
import type { Cluster } from './cluster'
import { collectServices } from './collectServices'
import { resolveService } from './resolveService'

/** Collects requirements from the full composition of the management scope. */
export function collectRequirements(
  clusters: readonly Cluster[],
): Map<string, CollectedResource[]> {
  const services = collectServices(clusters)
  const result = new Map<string, CollectedResource[]>()
  for (const address of services.keys()) {
    result.set(address, [])
  }

  for (const { name: sourceCluster, components } of clusters) {
    for (const { name: source, requires } of components) {
      if (!Array.isArray(requires)) {
        throw new TypeError(`Invalid requirements for component "${source}.${sourceCluster}".`)
      }

      for (const resource of requires) {
        if (
          typeof resource !== 'object'
          || resource === null
          || typeof resource.type !== 'string'
          || !resource.type.trim()
          || !('config' in resource)
        ) {
          throw new TypeError(`Invalid resource from component "${source}.${sourceCluster}".`)
        }

        const { address } = resolveService(resource.name, sourceCluster, services)
        const group = result.get(address) ?? []
        group.push({ source, sourceCluster, resource })
        result.set(address, group)
      }
    }
  }

  return result
}
