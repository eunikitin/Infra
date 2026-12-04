import type { Component } from './component'
import type { CollectedExtension } from './extensions'

export function buildDependencyGraph(
  components: readonly Component[],
  extensions: ReadonlyMap<string, readonly CollectedExtension[]>,
): Map<string, Set<string>> {
  const graph = new Map<string, Set<string>>()
  for (const { name } of components) {
    graph.set(name, new Set<string>())
  }

  for (const [recipient, group] of extensions) {
    if (!recipient || !graph.has(recipient)) {
      throw new Error(`Unknown recipient: ${recipient}`)
    }

    for (const { source } of group) {
      const dependencies = graph.get(source)
      if (!dependencies) {
        throw new Error(`Unknown source: ${source}`)
      }
      if (source !== recipient) {
        dependencies.add(recipient)
      }
    }
  }

  return graph
}
