import type { RootCaVaultContext } from './rootCaVault'
import { Buffer } from 'node:buffer'
import { createPrivateKey, X509Certificate } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { issueNginxCertificate } from './nginxCertificateAuthority'
import { publishPkiFile } from './rootCaFiles'

const renewalWindow = 10 * 24 * 60 * 60 * 1000
const serverAuth = '1.3.6.1.5.5.7.3.1'
const nginxTlsDirectory = 'data/pki/tls'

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

function verifyCertificate(
  pem: string | Buffer,
  keyPem: Buffer,
  root: X509Certificate,
  dnsNames: string[],
): X509Certificate {
  const certificate = new X509Certificate(pem)
  const key = createPrivateKey(keyPem)
  const now = Date.now()
  const actualNames = certificate.subjectAltName?.split(', ').sort().join(',')
  const expectedNames = dnsNames.map(name => `DNS:${name}`).sort().join(',')
  if (certificate.ca || !certificate.checkIssued(root) || !certificate.verify(root.publicKey)
    || !certificate.checkPrivateKey(key) || key.asymmetricKeyType !== 'ec'
    || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1'
    || certificate.keyUsage?.length !== 1 || certificate.keyUsage[0] !== serverAuth
    || certificate.validFromDate.getTime() > now || certificate.validToDate.getTime() - now < renewalWindow
    || actualNames !== expectedNames) {
    throw new Error('The nginx certificate failed CA, key, server usage, expiry or DNS SAN verification.')
  }
  return certificate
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
  context: RootCaVaultContext,
  root: X509Certificate,
  dnsNames: string[],
): Promise<{ status: NginxTlsResult['status'], certificate: X509Certificate }> {
  const path = join(context.rootDir, nginxTlsDirectory, 'nginx.pem')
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
  const generationPath = join(rootDir, nginxTlsDirectory, 'generation')
  const generation = `${certificate.fingerprint256.replaceAll(':', '').toLowerCase()}\n`
  if ((await readOptionalFile(generationPath))?.toString() !== generation) {
    await publishPkiFile(generationPath, generation, 'public')
  }
}
