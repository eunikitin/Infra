import type { ServiceInstance } from './collectServices'
import { isAddressPart } from './isAddressPart'

export function resolveService(
  address: string,
  sourceCluster: string,
  services: ReadonlyMap<string, ServiceInstance>,
): ServiceInstance {
  if (!isAddressPart(sourceCluster)) {
    throw new Error(`Invalid source cluster name "${String(sourceCluster)}".`)
  }

  const [name, cluster = sourceCluster, ...rest] = typeof address === 'string'
    ? address.split('.')
    : []
  if (!isAddressPart(name) || !isAddressPart(cluster) || rest.length > 0) {
    throw new Error(`Invalid service address "${String(address)}" from cluster "${sourceCluster}".`)
  }

  const fullAddress = `${name}.${cluster}`
  const instance = services.get(fullAddress)
  if (!instance) {
    throw new Error(`Unknown service "${fullAddress}" requested from cluster "${sourceCluster}".`)
  }

  const { service } = instance
  if (cluster !== sourceCluster && (!('public' in service) || service.public !== true)) {
    throw new Error(`Service "${fullAddress}" is private to cluster "${cluster}" and inaccessible from "${sourceCluster}".`)
  }

  return instance
}
