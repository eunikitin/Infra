import { isAbsolute } from 'node:path'
import { bao } from '../client/bao'
import { resultData } from '../client/resultData'

export interface VaultSealStatus {
  initialized: boolean
  sealed: boolean
  threshold: number
  progress: number
}

async function readSealStatus(rootDir: string, key?: string): Promise<VaultSealStatus> {
  const context = { rootDir, namespace: '' }
  try {
    const response = key === undefined
      ? await bao(context, 'read', 'sys/seal-status')
      : await bao(context, 'write', 'sys/unseal', ['key=-'], key)
    const { initialized, sealed, t: threshold, progress } = resultData(response)
    if (typeof initialized === 'boolean' && typeof sealed === 'boolean'
      && typeof threshold === 'number' && Number.isSafeInteger(threshold) && threshold >= 0
      && typeof progress === 'number' && Number.isSafeInteger(progress) && progress >= 0) {
      return {
        initialized,
        sealed,
        threshold,
        progress,
      }
    }
  }
  catch {
    // Command and parse errors may include response contents.
  }
  throw new Error(key === undefined
    ? 'Could not read the OpenBao seal status. Ensure the openbao Compose service is running.'
    : 'Could not submit an OpenBao unseal key. Check that the key is valid and OpenBao is running.')
}

export async function getVaultSealStatus(rootDir: string): Promise<VaultSealStatus> {
  if (!isAbsolute(rootDir)) {
    throw new Error('OpenBao seal status requires an absolute rootDir.')
  }
  const status = await readSealStatus(rootDir)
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
    status = await readSealStatus(rootDir, share)
    if (!status.sealed) {
      return
    }
  }

  throw new Error(`OpenBao remains sealed (${status.progress} of ${status.threshold} key shares accepted). Retry with the remaining unseal keys.`)
}
