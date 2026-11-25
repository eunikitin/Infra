import type { X509Certificate } from 'node:crypto'
import { Buffer } from 'node:buffer'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { rootCertificates } from 'node:tls'
import { caBundlePath, rootCaDerPath, rootCaFingerprintPath, rootCaPemPath } from '../paths'
import { publishPkiFile } from '../shared/publishPkiFile'

export async function publishRootTrust(rootDir: string, certificate: X509Certificate): Promise<void> {
  const pem = `${certificate.toString().trimEnd()}\n`
  const fingerprint = `${certificate.fingerprint256.replaceAll(':', '').toLowerCase()}\n`
  const exports: Record<string, Buffer> = {
    [rootCaPemPath]: Buffer.from(pem),
    [rootCaDerPath]: certificate.raw,
    [caBundlePath]: Buffer.from(`${rootCertificates.join('\n')}\n${pem}`),
    [rootCaFingerprintPath]: Buffer.from(fingerprint),
  }
  for (const [relativePath, contents] of Object.entries(exports)) {
    const path = join(rootDir, relativePath)
    try {
      if (contents.equals(await readFile(path))) {
        continue
      }
    }
    catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
        throw error
      }
    }
    await publishPkiFile(path, contents, 'public')
  }
}
