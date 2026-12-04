import type { CollectedResource } from '../resources'

export class UnsupportedResourceError extends Error {
  constructor({ source, sourceCluster, resource }: CollectedResource) {
    super(`Unsupported resource ${resource.name}/${resource.type} from ${source}.${sourceCluster}.`)
    this.name = 'UnsupportedResourceError'
  }
}
