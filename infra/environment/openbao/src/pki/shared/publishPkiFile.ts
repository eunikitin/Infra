import type { Buffer } from 'node:buffer'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { link, mkdir, open, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { promisify } from 'node:util'

const executeFile = promisify(execFile)

export async function publishPkiFile(
  path: string,
  contents: string | Buffer,
  access: 'public' | 'private' | 'private-create',
): Promise<void> {
  const privateFile = access !== 'public'
  const directory = dirname(path)
  await mkdir(directory, {
    recursive: true,
    mode: privateFile ? 0o700 : 0o755,
  })
  const temporary = join(directory, `.pki-${randomUUID()}.tmp`)
  const file = await open(temporary, 'wx', privateFile ? 0o600 : 0o644)
  try {
    try {
      if (privateFile && process.platform === 'win32') {
        // POSIX mode does not set a Windows ACL. Restrict the empty temporary
        // file to its owner before writing private key material.
        await executeFile('icacls.exe', [
          temporary,
          '/grant:r',
          '*S-1-3-4:F',
          '/inheritance:r',
        ], { windowsHide: true })
      }
      await file.writeFile(contents)
      await file.sync()
    }
    finally {
      await file.close()
    }
    if (access === 'private-create') {
      // The recovery file must never replace an existing copy.
      await link(temporary, path)
    }
    else {
      await rename(temporary, path)
    }
  }
  finally {
    await rm(temporary, { force: true })
  }
}
