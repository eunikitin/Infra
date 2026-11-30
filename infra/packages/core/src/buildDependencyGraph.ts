import type { CollectedExtension, ExtensionSource } from './extensions'

export function buildDependencyGraph(
  sources: readonly ExtensionSource[],
  extensions: ReadonlyMap<string, readonly CollectedExtension[]>,
): Map<string, Set<string>> {
  const graph = new Map<string, Set<string>>()
  for (const { name } of sources) {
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
