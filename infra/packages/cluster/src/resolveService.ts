import type { ServiceInstance } from './collectServices'
import { isAddressPart } from './isAddressPart'

export function resolveService(
  serviceAddress: string,
  requestingClusterName: string,
  services: ReadonlyMap<string, ServiceInstance>,
): ServiceInstance {
  if (!isAddressPart(requestingClusterName)) {
    throw new Error(`Invalid source cluster name "${String(requestingClusterName)}".`)
  }

  const [serviceName, clusterName = requestingClusterName, ...rest] = typeof serviceAddress === 'string'
    ? serviceAddress.split('.')
    : []
  if (!isAddressPart(serviceName) || !isAddressPart(clusterName) || rest.length > 0) {
    throw new Error(`Invalid service address "${String(serviceAddress)}" from cluster "${requestingClusterName}".`)
  }

  const fullAddress = `${serviceName}.${clusterName}`
  const instance = services.get(fullAddress)
  if (!instance) {
    throw new Error(`Unknown service "${fullAddress}" requested from cluster "${requestingClusterName}".`)
  }

  if (clusterName !== requestingClusterName && instance.service.public !== true) {
    throw new Error(`Service "${fullAddress}" is private to cluster "${clusterName}" and inaccessible from "${requestingClusterName}".`)
  }

  return instance
}
