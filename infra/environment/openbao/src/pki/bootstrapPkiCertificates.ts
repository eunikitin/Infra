import type { NginxTlsResult } from './nginx/publishCertificate'
import type { RootCaPrompts } from './root/reconcileRootCa'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import lockfile from 'proper-lockfile'
import { publishNginxTls, publishNginxTlsGeneration } from './nginx/publishCertificate'
import { pkiDirectory, pkiNamespace, rootCaLockPath } from './paths'
import { publishRootTrust } from './root/publishRootTrust'
import { reconcileRootCa } from './root/reconcileRootCa'

interface PkiContext {
  rootDir: string
  vaultToken: string
}

interface PkiCertificatesResult {
  fingerprint: string
  recoveryFileMatches: boolean
  nginx: NginxTlsResult
}

export async function bootstrapPkiCertificates(
  context: PkiContext,
  prompts: RootCaPrompts,
  dnsNames: string[],
): Promise<PkiCertificatesResult> {
  const directory = join(context.rootDir, pkiDirectory)
  await mkdir(directory, { recursive: true })
  const release = await lockfile.lock(directory, {
    lockfilePath: join(context.rootDir, rootCaLockPath),
  })
  try {
    const vault = { ...context, namespace: pkiNamespace }
    const { certificate, recoveryFileMatches } = await reconcileRootCa(vault, prompts)
    const { status, certificate: nginxCertificate } = await publishNginxTls(vault, certificate, dnsNames)
    await publishRootTrust(context.rootDir, certificate)
    await publishNginxTlsGeneration(context.rootDir, nginxCertificate)
    const nginx = { status, validTo: nginxCertificate.validToDate }
    return { fingerprint: certificate.fingerprint256, recoveryFileMatches, nginx }
  }
  finally {
    await release()
  }
}
