import type { ConfigurationChange, ConfigurationChanges } from './compareConfiguration'
import { Buffer } from 'node:buffer'
import { lstat, mkdir, unlink, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import process from 'node:process'
import { compareConfiguration } from './compareConfiguration'

async function statIfExists(path: string): Promise<Awaited<ReturnType<typeof lstat>> | undefined> {
  return lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') {
      return undefined
    }
    throw error
  })
}

async function assertDirectoryPath(path: string): Promise<void> {
  const parent = dirname(path)
  if (parent !== path) {
    await assertDirectoryPath(parent)
  }
  const stat = await statIfExists(path)
  if (stat && !stat.isDirectory()) {
    throw new Error(`Expected a directory at ${path}.`)
  }
}

function pathKey(name: string): string {
  return process.platform === 'win32'
    ? name.toLowerCase()
    : name
}

function resolveConfigurationPath(root: string, name: string): string {
  const path = resolve(root, name)
  const key = relative(root, path).split(sep).join('/')
  if (!name || isAbsolute(name) || isAbsolute(key) || key === '..' || key.startsWith('../') || key !== name || name.includes('\0')) {
    throw new Error(`Invalid configuration file path: ${name}.`)
  }

  if (process.platform === 'win32' && name.split('/').some(part =>
    /[<>:"|?*\\]/u.test(part)
    || /[ .]$/u.test(part)
    || /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu.test(part),
  )) {
    throw new Error(`Invalid Windows configuration file path: ${name}.`)
  }
  return path
}

async function validatePaths(root: string, changes: ConfigurationChanges, signal?: AbortSignal): Promise<void> {
  await assertDirectoryPath(root)
  const names = new Set([
    ...changes.keys(),
  ].map(pathKey))
  if (names.size !== changes.size) {
    throw new Error('Duplicate configuration file paths.')
  }

  for (const [name, change] of changes) {
    signal?.throwIfAborted()
    const path = resolveConfigurationPath(root, name)
    const parts = pathKey(name).split('/')
    for (let i = 1; i < parts.length; i++) {
      if (names.has(parts.slice(0, i).join('/'))) {
        throw new Error(`Conflicting configuration file path: ${name}.`)
      }
    }

    await assertDirectoryPath(dirname(path))
    const stat = await statIfExists(path)
    if (change.type === 'added'
      ? stat !== undefined
      : !stat?.isFile()) {
      throw new Error(`Unexpected configuration file state at ${path}.`)
    }
    if (change.type === 'modified' && stat && stat.nlink > 1) {
      throw new Error(`Cannot modify a hard-linked configuration file: ${path}.`)
    }
  }
}

function matchesChange(expected: ConfigurationChange, actual: ConfigurationChange): boolean {
  if (expected.type !== actual.type) {
    return false
  }
  return (!('before' in expected) || ('before' in actual && Buffer.from(expected.before).equals(actual.before)))
    && (!('after' in expected) || ('after' in actual && Buffer.from(expected.after).equals(actual.after)))
}

async function validateChanges(root: string, changes: ConfigurationChanges, signal?: AbortSignal): Promise<void> {
  await validatePaths(root, changes, signal)
  const files = new Map<string, Uint8Array>()
  for (const [name, change] of changes) {
    if (change.type !== 'deleted') {
      files.set(name, change.after)
    }
  }

  const actual = await compareConfiguration(root, files, signal)
  if (actual.size !== changes.size) {
    throw new Error('Configuration changed after the plan was prepared.')
  }
  for (const [name, change] of changes) {
    const current = actual.get(name)
    if (!current || !matchesChange(change, current)) {
      throw new Error(`Configuration changed after the plan was prepared: ${name}.`)
    }
  }
}

export async function publishConfiguration(
  directory: string,
  changes: ConfigurationChanges,
  signal?: AbortSignal,
): Promise<void> {
  signal?.throwIfAborted()
  const root = resolve(directory)
  await validateChanges(root, changes, signal)

  for (const [name, change] of changes) {
    signal?.throwIfAborted()
    const path = resolveConfigurationPath(root, name)
    switch (change.type) {
      case 'added':
        await mkdir(dirname(path), { recursive: true })
        await writeFile(path, change.after, { flag: 'wx', signal })
        break
      case 'modified':
        await writeFile(path, change.after, { signal })
        break
      case 'deleted':
        await unlink(path)
        break
      case 'unchanged':
        break
    }
  }
}
