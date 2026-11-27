import type { BootstrapOperation } from '@infra/core'
import { execFile } from 'node:child_process'
import { chown, mkdir, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import process from 'node:process'
import { promisify } from 'node:util'
import { verdaccioDataDir, verdaccioStorageDir } from '../lib/credentials'

const executeFile = promisify(execFile)

export interface VerdaccioBootstrapResult {
  service: 'verdaccio'
  status: 'prepared'
  user?: string
}

export const bootstrap: BootstrapOperation<VerdaccioBootstrapResult> = async ({ rootDir }) => {
  const data = join(rootDir, verdaccioDataDir)
  const storage = join(rootDir, verdaccioStorageDir)
  await mkdir(data, { mode: 0o700, recursive: true })

  if (process.platform === 'win32' && (await readdir(data)).length === 0) {
    // Windows ignores POSIX directory modes. Keep credentials and signing state private.
    await executeFile('icacls.exe', [
      data,
      '/grant:r',
      '*S-1-3-4:(OI)(CI)F',
      '/inheritance:r',
    ], { windowsHide: true })
  }
  await mkdir(storage, { mode: 0o700, recursive: true })

  let user: string | undefined
  if (process.platform !== 'win32') {
    // The non-root container needs the UID and GID that own the host bind mount.
    let { uid, gid } = await stat(storage)
    if (uid === 0) {
      uid = 10001
      gid = 65533
      await chown(storage, uid, gid)
    }
    user = `${uid}:${gid}`
  }
  return { service: 'verdaccio', status: 'prepared', user }
}
