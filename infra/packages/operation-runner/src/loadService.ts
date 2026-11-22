import type { InfraService } from '@infra/core'
import { readFile } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isInfraService(value: unknown): value is InfraService {
  if (!isRecord(value)
    || typeof value.name !== 'string'
    || value.name.trim().length === 0
    || !isRecord(value.operations)) {
    return false
  }

  return Object.values(value.operations).every(operation =>
    operation === undefined || typeof operation === 'function',
  )
}

export async function loadService(packageDir: string): Promise<InfraService> {
  const manifest: unknown = JSON.parse(
    await readFile(resolve(packageDir, 'package.json'), 'utf8'),
  )

  if (!isRecord(manifest)
    || !isRecord(manifest.exports)
    || typeof manifest.exports['.'] !== 'string'
    || !manifest.exports['.'].startsWith('./')) {
    throw new Error('Service package must declare a relative string entry in exports["."].')
  }

  const entryPath = resolve(packageDir, manifest.exports['.'])
  const entryRelativePath = relative(packageDir, entryPath)
  if (entryRelativePath === '..'
    || entryRelativePath.startsWith('../')
    || entryRelativePath.startsWith('..\\')
    || isAbsolute(entryRelativePath)) {
    throw new Error('Service package entry must stay inside its package directory.')
  }

  const module: unknown = await import(pathToFileURL(entryPath).href)
  if (!isRecord(module) || !isInfraService(module.service)) {
    throw new Error('Service package must export service with a name and operation functions.')
  }

  return module.service
}
