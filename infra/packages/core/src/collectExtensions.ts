import type { CollectedExtension, ExtensionSource } from './extensions'

export function collectExtensions(
  sources: readonly ExtensionSource[],
): Map<string, CollectedExtension[]> {
  const result = new Map<string, CollectedExtension[]>()
  const names = new Set<string>()

  for (const { name, extensions } of sources) {
    if (typeof name !== 'string' || !name.trim() || names.has(name)) {
      throw new Error(`Invalid or duplicate source: ${String(name)}`)
    }
    names.add(name)

    for (const extension of extensions) {
      if (
        !extension
        || typeof extension.service !== 'string'
        || !extension.service.trim()
        || typeof extension.type !== 'string'
        || !extension.type.trim()
        || !('config' in extension)
      ) {
        throw new Error(`Invalid extension from source: ${name}`)
      }

      const { service } = extension
      const group = result.get(service) ?? []
      group.push({ source: name, extension })
      result.set(service, group)
    }
  }

  return result
}
