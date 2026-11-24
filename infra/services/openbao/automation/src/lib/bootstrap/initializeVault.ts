import type { Stats } from 'node:fs'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { lstat, mkdir, open, readFile, unlink } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import process from 'node:process'
import { json } from 'node:stream/consumers'

export type VaultInitializationStatus = 'initialized' | 'already-initialized'

const keysDirectory = 'secrets/openbao'
const keysFile = `${keysDirectory}/keys.txt`

async function isInitialized(dockerArgs: string[], rootDir: string): Promise<boolean> {
  const child = spawn('docker', [...dockerArgs, '-status', '-format=json'], {
    cwd: rootDir,
    stdio: ['ignore', 'pipe', 'ignore'],
    windowsHide: true,
  })

  try {
    const [[code], status] = await Promise.all([
      once(child, 'close'),
      json(child.stdout),
    ])
    const initialized = code === 0
    // OpenBao also uses exit code 2 for some connection errors.
    if ((initialized || code === 2) && typeof status === 'object' && status !== null
      && 'initialized' in status && status.initialized === initialized) {
      return initialized
    }
  }
  catch {
    // Require a valid status response before calling init.
  }

  throw new Error('Could not check OpenBao initialization status. Ensure the openbao Compose service is running.')
}

async function verifyKeysFile(path: string, allowMissing = false): Promise<void> {
  const contents = await readFile(path, 'utf8').catch((error: unknown) => {
    if (allowMissing && error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return undefined
    }
    throw error
  })
  if (contents === undefined) {
    return
  }

  const output: unknown = JSON.parse(contents)
  if (typeof output !== 'object' || output === null
    || !('unseal_keys_b64' in output) || !Array.isArray(output.unseal_keys_b64)
    || !('unseal_shares' in output) || output.unseal_shares !== 5 || output.unseal_keys_b64.length !== 5
    || !output.unseal_keys_b64.every(key => typeof key === 'string' && key.length > 0)
    || !('unseal_threshold' in output) || output.unseal_threshold !== 3
    || !('root_token' in output) || typeof output.root_token !== 'string' || output.root_token.length === 0) {
    throw new Error('OpenBao returned incomplete initialization data.')
  }
}

export async function initializeVault(rootDir: string): Promise<VaultInitializationStatus> {
  if (!isAbsolute(rootDir)) {
    throw new Error('openbao bootstrap requires an absolute rootDir.')
  }

  const dockerArgs = [
    'compose',
    '-f',
    join(rootDir, 'infra/compose/compose.yaml'),
    'exec',
    '--no-tty',
    '--interactive=false',
    '--env',
    'BAO_ADDR=http://127.0.0.1:8200',
    '--env',
    'BAO_MAX_RETRIES=0',
    'openbao',
    'bao',
    'operator',
    'init',
  ]

  const keysPath = join(rootDir, keysFile)
  if (await isInitialized(dockerArgs, rootDir)) {
    await verifyKeysFile(keysPath, true).catch(() => {
      throw new Error(`OpenBao is already initialized, but ${keysFile} could not be verified. Check for an ongoing bootstrap or recover the initialization keys.`)
    })
    return 'already-initialized'
  }

  await mkdir(join(rootDir, keysDirectory), { recursive: true, mode: 0o700 })
  const file = await open(keysPath, 'wx', 0o600).catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'EEXIST') {
      throw new Error(`${keysFile} already exists while OpenBao is uninitialized. Check whether another bootstrap is running and inspect the existing file before retrying.`)
    }
    throw error
  })

  let initAttempted = false
  let reservation: Stats | undefined
  try {
    if (process.platform === 'win32') {
      // Windows ignores the POSIX mode for access control. Grant access to the file owner.
      const permissions = spawn('icacls.exe', [
        keysPath,
        '/grant:r',
        '*S-1-3-4:F',
        '/inheritance:r',
      ], { stdio: 'ignore', windowsHide: true })
      const [code] = await once(permissions, 'close').catch(() => [null])
      if (code !== 0) {
        throw new Error(`Could not restrict access to ${keysFile}. OpenBao initialization was skipped.`)
      }
    }

    initAttempted = true
    const child = spawn('docker', [...dockerArgs, '-format=json'], {
      cwd: rootDir,
      stdio: ['ignore', file.fd, 'ignore'],
      windowsHide: true,
    })
    const [code] = await once(child, 'close')
    if (code !== 0) {
      throw new Error('OpenBao initialization command failed.')
    }
    await file.sync()
    await verifyKeysFile(keysPath)
    return 'initialized'
  }
  catch {
    reservation = await file.stat().catch(() => undefined)
  }
  finally {
    await file.close()
  }

  if (reservation?.size === 0 && (!initAttempted || await isInitialized(dockerArgs, rootDir).then(initialized => !initialized, () => false))) {
    // Keep any file that replaced the original reservation during the attempt.
    const current = await lstat(keysPath).catch(() => undefined)
    if (current?.isFile() && current.size === 0 && current.dev === reservation.dev && current.ino === reservation.ino) {
      await unlink(keysPath).catch(() => {
        throw new Error(`OpenBao is uninitialized, but the empty reservation ${keysFile} could not be removed.`)
      })
      throw new Error(initAttempted
        ? 'OpenBao initialization failed. The server is still uninitialized, and bootstrap can be retried.'
        : `Could not restrict access to ${keysFile}. OpenBao is still uninitialized, and bootstrap can be retried.`)
    }
  }

  throw new Error(`Could not complete OpenBao initialization and verify ${keysFile}. OpenBao may already be initialized. The file was kept as written.`)
}
