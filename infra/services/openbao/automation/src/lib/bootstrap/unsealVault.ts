import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { isAbsolute } from 'node:path'
import { Readable } from 'node:stream'
import { json } from 'node:stream/consumers'
import { pipeline } from 'node:stream/promises'
import { baoExecArgs } from './baoExecArgs'

export interface VaultSealStatus {
  initialized: boolean
  sealed: boolean
  threshold: number
  progress: number
}

async function readSealStatus(
  rootDir: string,
  command: string[],
  errorMessage: string,
  key?: string,
): Promise<VaultSealStatus> {
  try {
    const args = [
      ...baoExecArgs(rootDir, key !== undefined),
      ...command,
    ]
    const child = spawn('docker', args, {
      cwd: rootDir,
      stdio: ['pipe', 'pipe', 'ignore'],
      timeout: 30_000,
      windowsHide: true,
    })
    const [[code], output] = await Promise.all([
      once(child, 'close'),
      json(child.stdout) as Promise<unknown>,
      pipeline(Readable.from([key ?? '']), child.stdin),
    ])
    if (code === 0 && typeof output === 'object' && output !== null && 'data' in output) {
      const data = output.data
      if (typeof data === 'object' && data !== null
        && 'initialized' in data && typeof data.initialized === 'boolean'
        && 'sealed' in data && typeof data.sealed === 'boolean'
        && 't' in data && typeof data.t === 'number' && Number.isSafeInteger(data.t) && data.t >= 0
        && 'progress' in data && typeof data.progress === 'number' && Number.isSafeInteger(data.progress) && data.progress >= 0) {
        return {
          initialized: data.initialized,
          sealed: data.sealed,
          threshold: data.t,
          progress: data.progress,
        }
      }
    }
  }
  catch {
    // Command and parse errors may include response contents.
  }
  throw new Error(errorMessage)
}

export async function getVaultSealStatus(rootDir: string): Promise<VaultSealStatus> {
  if (!isAbsolute(rootDir)) {
    throw new Error('OpenBao seal status requires an absolute rootDir.')
  }
  const status = await readSealStatus(rootDir, ['read', '-format=json', 'sys/seal-status'], 'Could not read the OpenBao seal status. Ensure the openbao Compose service is running.')
  if (status.initialized && status.sealed && status.progress >= status.threshold) {
    throw new Error('OpenBao did not report a valid threshold for manual unseal.')
  }
  return status
}

export async function unsealVault(rootDir: string, keys: readonly string[]): Promise<void> {
  let status = await getVaultSealStatus(rootDir)
  if (!status.initialized) {
    throw new Error('Initialize OpenBao before unsealing it.')
  }
  if (!status.sealed) {
    return
  }

  const shares = keys.map(key => key.trim())
  if (shares.some(share => !share || /\s/.test(share) || share.includes('\0'))) {
    throw new Error('Enter each OpenBao unseal key as a single nonempty value.')
  }
  if (new Set(shares).size !== shares.length) {
    throw new Error('Enter different OpenBao unseal keys.')
  }

  const remaining = status.threshold - status.progress
  if (shares.length < remaining) {
    throw new Error('Provide enough OpenBao unseal keys to reach the current threshold.')
  }

  for (const share of shares) {
    status = await readSealStatus(rootDir, [
      'write',
      '-format=json',
      'sys/unseal',
      'key=-',
    ], 'Could not submit an OpenBao unseal key. Check that the key is valid and OpenBao is running.', share)
    if (!status.sealed) {
      return
    }
  }

  throw new Error(`OpenBao remains sealed (${status.progress} of ${status.threshold} key shares accepted). Retry with the remaining unseal keys.`)
}
