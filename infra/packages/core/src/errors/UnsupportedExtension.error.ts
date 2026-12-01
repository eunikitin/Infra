import type { CollectedExtension } from '../extensions'

export class UnsupportedExtensionError extends Error {
  constructor({ source, extension }: CollectedExtension) {
    super(`Unsupported extension from ${source}: ${extension.name}/${extension.type}.`)
    this.name = 'UnsupportedExtensionError'
  }
}
