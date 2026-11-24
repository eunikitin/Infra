import type { KeyObject } from 'node:crypto'
import { Buffer } from 'node:buffer'
import { execFile, spawn } from 'node:child_process'
import { createPrivateKey, randomUUID, X509Certificate } from 'node:crypto'
import { once } from 'node:events'
import { link, mkdir, open, readFile, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { Readable } from 'node:stream'
import { buffer } from 'node:stream/consumers'
import { pipeline } from 'node:stream/promises'
import { rootCertificates } from 'node:tls'
import { promisify } from 'node:util'

export const recoveryRootPath = 'secrets/pki/root-ca-recovery.pem'

export interface RecoveryRoot {
  certificate: X509Certificate
  encryptedKey: string
}

const executeFile = promisify(execFile)

function isMissingFile(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}

export function validateRootCertificate(certificate: X509Certificate): void {
  if (!certificate.ca || !certificate.checkIssued(certificate) || !certificate.verify(certificate.publicKey)) {
    throw new Error('Expected a self-signed root CA certificate.')
  }
  const now = Date.now()
  if (now < certificate.validFromDate.getTime() || now > certificate.validToDate.getTime()) {
    throw new Error('The root CA certificate is outside its validity period.')
  }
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
    if (isMissingFile(error)) {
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

export async function publishPkiFile(
  path: string,
  contents: string | Buffer,
  access: 'public' | 'private' | 'private-create',
): Promise<void> {
  const privateFile = access !== 'public'
  const directory = dirname(path)
  await mkdir(directory, {
    recursive: true,
    mode: privateFile ? 0o700 : 0o755,
  })
  const temporary = join(directory, `.pki-${randomUUID()}.tmp`)
  const file = await open(temporary, 'wx', privateFile ? 0o600 : 0o644)
  try {
    try {
      if (privateFile && process.platform === 'win32') {
        // POSIX mode does not set a Windows ACL. Restrict the empty temporary
        // file to its owner before writing private key material.
        await executeFile('icacls.exe', [
          temporary,
          '/grant:r',
          '*S-1-3-4:F',
          '/inheritance:r',
        ], { windowsHide: true })
      }
      await file.writeFile(contents)
      await file.sync()
    }
    finally {
      await file.close()
    }
    if (access === 'private-create') {
      // The recovery file must never replace an existing copy.
      await link(temporary, path)
    }
    else {
      await rename(temporary, path)
    }
  }
  finally {
    await rm(temporary, { force: true })
  }
}

export async function runLocalOpenSsl(rootDir: string, args: string[], input?: Buffer): Promise<Buffer> {
  // The state database already runs a pinned Debian image with OpenSSL. Run a
  // separate process from that image, without its networks or database mounts.
  const { stdout } = await executeFile('docker', [
    'compose',
    '-f',
    join(rootDir, 'infra/compose/compose.yaml'),
    'images',
    '--quiet',
    'opentofu-state-postgres',
  ], { cwd: rootDir, windowsHide: true, timeout: 20_000 })
  const imageId = stdout.trim()
  if (!/^(?:sha256:)?[a-f\d]{12,64}$/.test(imageId)) {
    throw new Error('Could not identify the running OpenTofu state database image for OpenSSL.')
  }
  try {
    const child = spawn('docker', [
      'run',
      '--rm',
      `--interactive=${input !== undefined}`,
      '--network',
      'none',
      '--read-only',
      '--log-driver',
      'none',
      '--pull',
      'never',
      '--entrypoint',
      'openssl',
      imageId,
      ...args,
    ], {
      cwd: rootDir,
      windowsHide: true,
      timeout: 60_000,
      stdio: ['pipe', 'pipe', 'ignore'],
    })
    const [[code], output] = await Promise.all([
      once(child, 'close'),
      buffer(child.stdout),
      pipeline(Readable.from(input
        ? [input]
        : []), child.stdin),
    ])
    if (code === 0) {
      return output
    }
    output.fill(0)
  }
  catch {
    // Command errors can contain submitted or generated key material.
  }
  throw new Error('Could not complete the local Docker OpenSSL operation.')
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

export async function publishRootTrust(rootDir: string, certificate: X509Certificate): Promise<void> {
  const trustDir = join(rootDir, 'data/pki/trust')
  const pem = `${certificate.toString().trimEnd()}\n`
  const fingerprint = `${certificate.fingerprint256.replaceAll(':', '').toLowerCase()}\n`
  const exports: Record<string, Buffer> = {
    'root_ca.crt': Buffer.from(pem),
    'root_ca.cer': certificate.raw,
    'ca-bundle.crt': Buffer.from(`${rootCertificates.join('\n')}\n${pem}`),
    'root_ca.sha256': Buffer.from(fingerprint),
  }
  for (const [name, contents] of Object.entries(exports)) {
    const path = join(trustDir, name)
    try {
      if (contents.equals(await readFile(path))) {
        continue
      }
    }
    catch (error) {
      if (!isMissingFile(error)) {
        throw error
      }
    }
    await publishPkiFile(path, contents, 'public')
  }
}
