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

  for (const { name: clusterName, components } of clusters) {
    for (const { name: componentName, requires } of components) {
      if (!Array.isArray(requires)) {
        throw new TypeError(`Invalid requirements for component "${componentName}.${clusterName}".`)
      }

      for (const resource of requires) {
        if (
          typeof resource !== 'object'
          || resource === null
          || typeof resource.type !== 'string'
          || !resource.type.trim()
          || !('config' in resource)
        ) {
          throw new TypeError(`Invalid resource from component "${componentName}.${clusterName}".`)
        }

        const { address } = resolveService(resource.serviceAddress, clusterName, services)
        const group = result.get(address) ?? []
        group.push({ componentName, clusterName, resource })
        result.set(address, group)
      }
    }
  }

  return result
}
