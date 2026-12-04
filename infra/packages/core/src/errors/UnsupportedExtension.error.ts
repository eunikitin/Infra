import type { CollectedExtension } from '../extensions'

export class UnsupportedExtensionError extends Error {
  constructor({ source, sourceCluster, extension }: CollectedExtension) {
    super(`Unsupported extension ${extension.name}/${extension.type} from ${source}.${sourceCluster}.`)
    this.name = 'UnsupportedExtensionError'
  }
}
