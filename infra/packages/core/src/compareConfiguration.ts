import { Buffer } from 'node:buffer'
import { readdir, readFile } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'

export type ConfigurationChange
  = | { readonly type: 'added', readonly after: Uint8Array }
    | { readonly type: 'modified' | 'unchanged', readonly before: Uint8Array, readonly after: Uint8Array }
    | { readonly type: 'deleted', readonly before: Uint8Array }

export type ConfigurationChanges = ReadonlyMap<string, ConfigurationChange>

function normalizeGeneratedFiles(
  root: string,
  files: ReadonlyMap<string, string | Uint8Array>,
): Map<string, Uint8Array> {
  const desired = new Map<string, Uint8Array>()
  for (const [path, contents] of files) {
    const key = relative(root, resolve(root, path))
    if (isAbsolute(path) || isAbsolute(key) || !key || key === '..' || key.startsWith(`..${sep}`)) {
      throw new Error(`Expected a relative configuration file path inside ${root}: ${path}.`)
    }
    const name = key.split(sep).join('/')
    if (desired.has(name)) {
      throw new Error(`Duplicate configuration file: ${name}.`)
    }
    const bytes = typeof contents === 'string'
      ? Buffer.from(contents, 'utf8')
      : Buffer.from(contents)
    desired.set(name, bytes)
  }
  return desired
}

export async function compareConfiguration(
  directory: string,
  files: ReadonlyMap<string, string | Uint8Array>,
  signal?: AbortSignal,
): Promise<ConfigurationChanges> {
  signal?.throwIfAborted()
  const root = resolve(directory)
  const desired = normalizeGeneratedFiles(root, files)

  const entries = await readdir(root, { recursive: true, withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT' && error.path === root) {
      return []
    }
    throw error
  })

  const changes = new Map<string, ConfigurationChange>()
  for (const entry of entries) {
    if (entry.isDirectory()) {
      continue
    }
    const path = join(entry.parentPath, entry.name)
    const name = relative(root, path).split(sep).join('/')
    if (!entry.isFile()) {
      throw new Error(`Expected a regular configuration file at ${path}.`)
    }

    const before = await readFile(path, { signal })
    const after = desired.get(name)
    if (after === undefined) {
      changes.set(name, { type: 'deleted', before })
    }
    else {
      const type = before.equals(after)
        ? 'unchanged'
        : 'modified'
      changes.set(name, { type, before, after })
      desired.delete(name)
    }
  }

  signal?.throwIfAborted()
  for (const [name, after] of desired) {
    changes.set(name, { type: 'added', after })
  }
  return changes
}
