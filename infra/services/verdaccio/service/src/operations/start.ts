import type { OperationContext } from '@infra/core'
import { execFile } from 'node:child_process'
import { chmod, chown, mkdir, readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import process from 'node:process'
import { promisify } from 'node:util'
import { composeEnvironment, runVerdaccioCompose } from '../lib/compose'
import { configurationPath, configurationSha256 } from '../lib/configuration'
import { storageOwner, storagePath } from '../lib/storage'

const executeFile = promisify(execFile)

export interface StartOptions {
  readonly expectedConfigSha256?: string
}

async function requireFile(path: string): Promise<void> {
  const details = await stat(path)
  if (!details.isFile() || details.size === 0) {
    throw new Error(`Expected a non-empty Verdaccio file at ${path}.`)
  }
}

async function prepareStorage(context: OperationContext): Promise<void> {
  context.signal?.throwIfAborted()
  const path = storagePath(context)
  await mkdir(path, { mode: 0o700, recursive: true })

  if (process.platform === 'win32') {
    if ((await readdir(path)).length === 0) {
      await executeFile('icacls.exe', [
        path,
        '/grant:r',
        '*S-1-3-4:(OI)(CI)F',
        '/inheritance:r',
      ], { signal: context.signal, windowsHide: true })
    }
    return
  }

  const storage = await stat(path)
  const { uid, gid } = storageOwner(storage)
  if (storage.uid !== uid || storage.gid !== gid) {
    await chown(path, uid, gid)
  }
  if ((storage.mode & 0o700) !== 0o700) {
    await chmod(path, (storage.mode & 0o7777) | 0o700)
  }
}

export async function start(
  context: OperationContext,
  { expectedConfigSha256 }: StartOptions = {},
): Promise<void> {
  const configPath = configurationPath(context)
  await Promise.all([
    requireFile(configPath),
    requireFile(join(context.paths.data, 'verdaccio', 'htpasswd')),
  ])
  const config = await readFile(configPath, { signal: context.signal })
  const configSha256 = configurationSha256(config)
  if (expectedConfigSha256 !== undefined && configSha256 !== expectedConfigSha256) {
    throw new Error('Published Verdaccio config.yaml does not match the prepared configuration.')
  }

  await prepareStorage(context)
  const environment = await composeEnvironment(context, configSha256)
  await runVerdaccioCompose(context, [
    'up',
    '--no-deps',
    '--wait',
    'verdaccio',
  ], environment)
}
