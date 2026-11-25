import type { KeyObject } from 'node:crypto'
import { Buffer } from 'node:buffer'
import { createPrivateKey, X509Certificate } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { recoveryRootPath } from '../paths'
import { publishPkiFile } from '../shared/publishPkiFile'
import { runLocalOpenSsl } from '../shared/runOpenSsl'
import { validateRootCertificate } from './validateRootCertificate'

interface RecoveryRoot {
  certificate: X509Certificate
  encryptedKey: string
}

function parseRecoveryRoot(contents: string): RecoveryRoot {
  const certPem = contents.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/)?.[0]
  const encryptedKey = contents.match(/-----BEGIN ENCRYPTED PRIVATE KEY-----\r?\n(?:[A-Z\d+/=]+\r?\n)+-----END ENCRYPTED PRIVATE KEY-----/i)?.[0]
  if (!certPem || !encryptedKey || contents.replace(certPem, '').replace(encryptedKey, '').trim()) {
    throw new Error(`Expected one CA certificate and its encrypted PKCS#8 key in ${recoveryRootPath}.`)
  }
  const certificate = new X509Certificate(certPem)
  validateRootCertificate(certificate)
  return { certificate, encryptedKey }
}

export async function readRecoveryRoot(rootDir: string): Promise<RecoveryRoot | undefined> {
  let contents: string
  try {
    contents = await readFile(join(rootDir, recoveryRootPath), 'utf8')
  }
  catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return undefined
    }
    throw error
  }
  return parseRecoveryRoot(contents)
}

function matchingPrivateKey(recovery: RecoveryRoot, passphrase: string): KeyObject {
  let key: KeyObject
  try {
    key = createPrivateKey({ key: recovery.encryptedKey, format: 'pem', passphrase })
  }
  catch {
    throw new Error(`Cannot decrypt the key in ${recoveryRootPath}. Check the recovery passphrase and file.`)
  }
  if (!recovery.certificate.checkPrivateKey(key)) {
    throw new Error(`The private key in ${recoveryRootPath} does not match its certificate.`)
  }
  return key
}

export function unlockRecoveryRoot(recovery: RecoveryRoot, passphrase: string): Buffer {
  const key = matchingPrivateKey(recovery, passphrase)
  return Buffer.from(key.export({ type: 'pkcs8', format: 'pem' }))
}

export async function generateRecoveryRoot(rootDir: string, passphrase: string): Promise<RecoveryRoot> {
  if (!passphrase || Buffer.byteLength(passphrase, 'utf8') > 1023 || /[\r\n\0]/.test(passphrase)) {
    throw new Error('Enter a nonempty, single-line recovery passphrase of at most 1023 UTF-8 bytes.')
  }
  const input = Buffer.from(`${passphrase}\n`, 'utf8')
  let bundle: Buffer
  try {
    bundle = await runLocalOpenSsl(rootDir, [
      'req',
      '-x509',
      '-newkey',
      'ec',
      '-pkeyopt',
      'ec_paramgen_curve:P-384',
      '-sha384',
      '-days',
      '3650',
      '-subj',
      '/CN=Infra Local Root CA',
      '-addext',
      'basicConstraints=critical,CA:TRUE',
      '-addext',
      'keyUsage=critical,keyCertSign,cRLSign',
      '-addext',
      'subjectKeyIdentifier=hash',
      '-addext',
      'authorityKeyIdentifier=keyid:always',
      '-passout',
      'stdin',
      '-keyout',
      '/dev/stdout',
      '-out',
      '/dev/stdout',
    ], input)
  }
  catch (error) {
    throw new Error('Docker OpenSSL could not generate the encrypted root CA recovery bundle.', { cause: error })
  }
  finally {
    input.fill(0)
  }
  const recovery = parseRecoveryRoot(bundle.toString('utf8'))
  matchingPrivateKey(recovery, passphrase)
  await publishPkiFile(join(rootDir, recoveryRootPath), bundle, 'private-create')
  return recovery
}
