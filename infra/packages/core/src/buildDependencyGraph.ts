import type { CollectedExtension, ExtensionSource } from './extensions'

export function buildDependencyGraph(
  sources: readonly ExtensionSource[],
  extensions: ReadonlyMap<string, readonly CollectedExtension[]>,
  serviceNames: ReadonlyMap<string, string>,
): Map<string, Set<string>> {
  const graph = new Map<string, Set<string>>()
  for (const { name } of sources) {
    graph.set(name, new Set<string>())
  }

  for (const [service, group] of extensions) {
    const target = serviceNames.get(service)
    if (!target || !graph.has(target)) {
      throw new Error(`Unknown service: ${service}`)
    }

    for (const { source } of group) {
      const dependencies = graph.get(source)
      if (!dependencies) {
        throw new Error(`Unknown source: ${source}`)
      }
      if (source !== target) {
        dependencies.add(target)
      }
    }
  }

  return graph
}
