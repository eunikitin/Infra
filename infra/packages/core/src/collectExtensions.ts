import type { Component } from './component'
import type { CollectedExtension } from './extensions'

export function collectExtensions(
  components: readonly Component[],
): Map<string, CollectedExtension[]> {
  const result = new Map<string, CollectedExtension[]>()
  const names = new Set<string>()

  for (const { name, requires } of components) {
    if (typeof name !== 'string' || !name.trim() || names.has(name)) {
      throw new Error(`Invalid or duplicate component: ${String(name)}`)
    }
    names.add(name)

    for (const extension of requires) {
      if (
        !extension
        || typeof extension.name !== 'string'
        || !extension.name.trim()
        || typeof extension.type !== 'string'
        || !extension.type.trim()
        || !('config' in extension)
      ) {
        throw new Error(`Invalid extension from source: ${name}`)
      }

      const recipient = extension.name
      const group = result.get(recipient) ?? []
      group.push({ source: name, extension })
      result.set(recipient, group)
    }
  }

  return result
}
