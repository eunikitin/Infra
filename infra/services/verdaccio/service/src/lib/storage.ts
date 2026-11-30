import type { OperationContext } from '@infra/core'
import type { Stats } from 'node:fs'
import { execFile } from 'node:child_process'
import { chmod, chown, mkdir, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import process from 'node:process'
import { promisify } from 'node:util'

const executeFile = promisify(execFile)

export function storagePath(context: OperationContext): string {
  return join(context.paths.data, 'verdaccio', 'storage')
}

export function storageOwner({ uid, gid }: Stats): { uid: number, gid: number } {
  if (uid === 0) {
    return { uid: 10001, gid: 65533 }
  }
  return { uid, gid }
}

export async function prepareStorage(context: OperationContext): Promise<void> {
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
