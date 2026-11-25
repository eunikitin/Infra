import type { Buffer } from 'node:buffer'
import { createPrivateKey, X509Certificate } from 'node:crypto'

const renewalWindow = 10 * 24 * 60 * 60 * 1000
const serverAuth = '1.3.6.1.5.5.7.3.1'

export function verifyCertificate(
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
