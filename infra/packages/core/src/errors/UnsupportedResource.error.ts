import type { CollectedResource } from '../resources'

export class UnsupportedResourceError extends Error {
  constructor({ componentName, clusterName, resource }: CollectedResource) {
    super(`Unsupported resource type "${resource.type}" for service "${resource.serviceAddress}" requested by component "${componentName}.${clusterName}".`)
    this.name = 'UnsupportedResourceError'
  }
}
