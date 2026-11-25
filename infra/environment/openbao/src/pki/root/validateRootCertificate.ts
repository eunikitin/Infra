import type { X509Certificate } from 'node:crypto'

export function validateRootCertificate(certificate: X509Certificate): void {
  if (!certificate.ca || !certificate.checkIssued(certificate) || !certificate.verify(certificate.publicKey)) {
    throw new Error('Expected a self-signed root CA certificate.')
  }
  const now = Date.now()
  if (now < certificate.validFromDate.getTime() || now > certificate.validToDate.getTime()) {
    throw new Error('The root CA certificate is outside its validity period.')
  }
}
