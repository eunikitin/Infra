import type { BaoContext } from '@infra/service-openbao'
import type { X509Certificate } from 'node:crypto'
import { generateRecoveryRoot, readRecoveryRoot, unlockRecoveryRoot } from './recoveryRoot'
import { activateRootCa, readActiveRootCa } from './rootCaVault'

export interface RootCaPrompts {
  requestPassphrase: (purpose: 'create' | 'import') => Promise<string>
  confirmReplacement: (openBaoFingerprint: string, diskFingerprint: string) => Promise<boolean>
}

interface RootCaResult {
  certificate: X509Certificate
  recoveryFileMatches: boolean
}

export async function reconcileRootCa(context: BaoContext, prompts: RootCaPrompts): Promise<RootCaResult> {
  let recovery = await readRecoveryRoot(context.rootDir)
  let active = await readActiveRootCa(context, recovery?.certificate)
  const replace = active && recovery && active.fingerprint256 !== recovery.certificate.fingerprint256
    && await prompts.confirmReplacement(active.fingerprint256, recovery.certificate.fingerprint256)

  if (!active || replace) {
    const passphrase = await prompts.requestPassphrase(recovery ? 'import' : 'create')
    recovery ??= await generateRecoveryRoot(context.rootDir, passphrase)
    const key = unlockRecoveryRoot(recovery, passphrase)
    try {
      active = await activateRootCa(context, recovery.certificate, key, active)
    }
    finally {
      key.fill(0)
    }
  }

  const verified = await readActiveRootCa(context)
  if (verified?.fingerprint256 !== active.fingerprint256) {
    throw new Error('The active OpenBao root changed. Restart bootstrap before publishing the trust files.')
  }
  return {
    certificate: verified,
    recoveryFileMatches: recovery?.certificate.fingerprint256 === active.fingerprint256,
  }
}
