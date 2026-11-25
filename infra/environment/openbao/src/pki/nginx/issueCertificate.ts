import type { BaoContext } from '@infra/service-openbao'
import type { Buffer } from 'node:buffer'
import { X509Certificate } from 'node:crypto'
import { bao, resultData } from '@infra/service-openbao'
import { signNginxPath } from '../paths'
import { runLocalOpenSsl } from '../shared/runOpenSsl'

const csrBegin = '-----BEGIN CERTIFICATE REQUEST-----'
const csrEnd = '-----END CERTIFICATE REQUEST-----'

export async function issueNginxCertificate(
  context: BaoContext,
  dnsNames: string[],
): Promise<{ certificate: string, privateKey: Buffer }> {
  const commonName = dnsNames[0]
  const output = await runLocalOpenSsl(context.rootDir, [
    'req',
    '-new',
    '-newkey',
    'ec',
    '-pkeyopt',
    'ec_paramgen_curve:P-256',
    '-noenc',
    '-sha256',
    // OpenBao takes the CN from the request parameters; DNS names live in SANs.
    '-subj',
    '/',
    '-addext',
    `subjectAltName=${dnsNames.map(name => `DNS:${name}`).join(',')}`,
    '-keyout',
    '/dev/stdout',
    '-out',
    '/dev/stdout',
  ])
  try {
    const start = output.indexOf(csrBegin)
    const end = output.indexOf(csrEnd, start + csrBegin.length)
    if (start <= 0 || end < 0 || output.indexOf('-----BEGIN PRIVATE KEY-----') !== 0
      || !output.subarray(0, start).includes('-----END PRIVATE KEY-----')) {
      throw new Error('Local OpenSSL did not return an nginx private key and CSR.')
    }

    const { certificate } = resultData(await bao(context, 'write', signNginxPath, [
      'csr=-',
      `common_name=${commonName}`,
      `alt_names=${dnsNames.join(',')}`,
    ], output.subarray(start, end + csrEnd.length)))
    if (typeof certificate !== 'string') {
      throw new TypeError('OpenBao did not return an nginx certificate.')
    }
    const pem = new X509Certificate(certificate).toString()
    // The caller owns the returned key and clears it after publication.
    const privateKey = output.subarray(0, start)
    output.subarray(start).fill(0)
    return { certificate: pem, privateKey }
  }
  catch (error) {
    output.fill(0)
    throw error
  }
}
