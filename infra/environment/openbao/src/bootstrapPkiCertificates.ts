import type { X509Certificate } from 'node:crypto'
import type { NginxTlsResult } from './nginxTlsFiles'
import type { RootCaVaultContext } from './rootCaVault'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import lockfile from 'proper-lockfile'
import { publishNginxTls, publishNginxTlsGeneration } from './nginxTlsFiles'
import { generateRecoveryRoot, publishRootTrust, readRecoveryRoot, unlockRecoveryRoot } from './rootCaFiles'
import { activateRootCa, readActiveRootCa } from './rootCaVault'

interface RootCaPrompts {
  requestPassphrase: (purpose: 'create' | 'import') => Promise<string>
  confirmReplacement: (openBaoFingerprint: string, diskFingerprint: string) => Promise<boolean>
}

interface RootCaResult {
  certificate: X509Certificate
  recoveryFileMatches: boolean
}

interface PkiCertificatesResult {
  fingerprint: string
  recoveryFileMatches: boolean
  nginx: NginxTlsResult
}

async function reconcileRootCa(context: RootCaVaultContext, prompts: RootCaPrompts): Promise<RootCaResult> {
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

export async function bootstrapPkiCertificates(
  context: RootCaVaultContext,
  prompts: RootCaPrompts,
  dnsNames: string[],
): Promise<PkiCertificatesResult> {
  const directory = join(context.rootDir, 'data/pki')
  await mkdir(directory, { recursive: true })
  const release = await lockfile.lock(directory, {
    lockfilePath: join(directory, '.root-ca.lock'),
  })
  try {
    const { certificate, recoveryFileMatches } = await reconcileRootCa(context, prompts)
    const { status, certificate: nginxCertificate } = await publishNginxTls(context, certificate, dnsNames)
    await publishRootTrust(context.rootDir, certificate)
    await publishNginxTlsGeneration(context.rootDir, nginxCertificate)
    const nginx = { status, validTo: nginxCertificate.validToDate }
    return { fingerprint: certificate.fingerprint256, recoveryFileMatches, nginx }
  }
  finally {
    await release()
  }
}
