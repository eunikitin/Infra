import type { BaoContext } from '@infra/service-openbao'
import type { X509Certificate } from 'node:crypto'
import { Buffer } from 'node:buffer'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { nginxTlsGenerationPath, nginxTlsPath } from '../paths'
import { publishPkiFile } from '../shared/publishPkiFile'
import { issueNginxCertificate } from './issueCertificate'
import { verifyCertificate } from './verifyCertificate'

export interface NginxTlsResult {
  status: 'issued' | 'reused'
  validTo: Date
}

async function readOptionalFile(path: string): Promise<Buffer | undefined> {
  try {
    return await readFile(path)
  }
  catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return undefined
    }
    throw error
  }
}

async function readCurrentCertificate(path: string, root: X509Certificate, dnsNames: string[]): Promise<X509Certificate | undefined> {
  const pem = await readOptionalFile(path)
  if (!pem) {
    return undefined
  }
  try {
    return verifyCertificate(pem, pem, root, dnsNames)
  }
  catch {
    // A damaged, expired or superseded pair needs reissuance.
    return undefined
  }
  finally {
    pem.fill(0)
  }
}

export async function publishNginxTls(
  context: BaoContext,
  root: X509Certificate,
  dnsNames: string[],
): Promise<{ status: NginxTlsResult['status'], certificate: X509Certificate }> {
  const path = join(context.rootDir, nginxTlsPath)
  const current = await readCurrentCertificate(path, root, dnsNames)
  let certificate = current
  if (!certificate) {
    const issued = await issueNginxCertificate(context, dnsNames)
    try {
      certificate = verifyCertificate(issued.certificate, issued.privateKey, root, dnsNames)
      // Nginx supports a single PEM for both directives, so one rename publishes
      // the matching pair on Linux and Windows without a symlink in the bind mount.
      const pem = Buffer.concat([
        Buffer.from(`${certificate.toString().trimEnd()}\n`),
        issued.privateKey,
      ])
      try {
        await publishPkiFile(path, pem, 'private')
      }
      finally {
        pem.fill(0)
      }
    }
    finally {
      issued.privateKey.fill(0)
    }
  }

  return {
    status: current ? 'reused' : 'issued',
    certificate,
  }
}

export async function publishNginxTlsGeneration(rootDir: string, certificate: X509Certificate): Promise<void> {
  // Derive the marker from the active PEM so retries repair an interrupted update.
  const generationPath = join(rootDir, nginxTlsGenerationPath)
  const generation = `${certificate.fingerprint256.replaceAll(':', '').toLowerCase()}\n`
  if ((await readOptionalFile(generationPath))?.toString() !== generation) {
    await publishPkiFile(generationPath, generation, 'public')
  }
}
