import { Buffer } from 'node:buffer'
import { spawn } from 'node:child_process'
import { createPrivateKey, X509Certificate } from 'node:crypto'
import { once } from 'node:events'
import { join } from 'node:path'
import process from 'node:process'
import { Readable } from 'node:stream'
import { text } from 'node:stream/consumers'
import { pipeline } from 'node:stream/promises'
import { validateRootCertificate } from './rootCaFiles'

export interface RootCaVaultContext {
  rootDir: string
  vaultToken: string
}

type BaoOperation = 'list' | 'read' | 'write'

interface Issuer {
  certificate: X509Certificate
  keyId: string
  canSign: boolean
}

export async function bao(
  context: RootCaVaultContext,
  operation: BaoOperation,
  path: string,
  args: string[] = [],
  input?: Buffer,
): Promise<unknown> {
  try {
    const child = spawn('docker', [
      'compose',
      '-f',
      join(context.rootDir, 'infra/compose/compose.yaml'),
      'exec',
      '--no-tty',
      `--interactive=${input !== undefined}`,
      '--env',
      'BAO_ADDR=http://127.0.0.1:8200',
      '--env',
      'BAO_MAX_RETRIES=0',
      '--env',
      'BAO_TOKEN',
      'openbao',
      'bao',
      operation,
      '-format=json',
      '-namespace=infra',
      path,
      ...args,
    ], {
      cwd: context.rootDir,
      env: { ...process.env, BAO_TOKEN: context.vaultToken },
      stdio: ['pipe', 'pipe', 'ignore'],
      timeout: 30_000,
      windowsHide: true,
    })
    const [[code], stdout] = await Promise.all([
      once(child, 'close'),
      text(child.stdout),
      pipeline(Readable.from(input
        ? [input]
        : []), child.stdin),
    ])
    // bao list -format=json returns an empty object and status 2 for an empty collection.
    if (operation === 'list' && code === 2 && stdout.trim() === '{}') {
      return []
    }
    if (code === 0) {
      return JSON.parse(stdout)
    }
  }
  catch {
    // Unfiltered command errors and server responses can contain submitted key material.
  }
  throw new Error(`OpenBao could not ${operation} infra/${path}. Check the service, permissions and PKI configuration.`)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function resultData(result: unknown): Record<string, unknown> {
  if (!isRecord(result) || !isRecord(result.data)) {
    throw new Error('OpenBao returned an invalid PKI response.')
  }
  return result.data
}

function isId(value: unknown): value is string {
  return typeof value === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value)
}

async function readIssuer(context: RootCaVaultContext, id: string): Promise<Issuer> {
  const data = resultData(await bao(context, 'read', `pki/issuer/${id}`))
  if (data.issuer_id !== id || typeof data.certificate !== 'string' || typeof data.key_id !== 'string'
    || typeof data.revoked !== 'boolean' || typeof data.usage !== 'string') {
    throw new Error('OpenBao returned an unexpected PKI issuer.')
  }
  return {
    certificate: new X509Certificate(data.certificate),
    keyId: data.key_id,
    canSign: !data.revoked && data.usage.split(',').some(usage => usage.trim() === 'issuing-certificates'),
  }
}

function signingRoot(issuer: Issuer): X509Certificate {
  if (!isId(issuer.keyId) || !issuer.canSign) {
    throw new Error('The OpenBao root issuer has no signing key or cannot issue certificates.')
  }
  validateRootCertificate(issuer.certificate)
  return issuer.certificate
}

function rootForComparison(issuer: Issuer, recoveryCertificate?: X509Certificate): X509Certificate | undefined {
  if (!recoveryCertificate) {
    return signingRoot(issuer)
  }
  // Report the current fingerprint even if the old issuer has expired.
  // The selected issuer is read again without a candidate before publication.
  if (issuer.certificate.fingerprint256 !== recoveryCertificate.fingerprint256) {
    return issuer.certificate
  }
  // Importing the matching recovery bundle can restore a missing signing key.
  return issuer.keyId
    ? signingRoot(issuer)
    : undefined
}

async function listIds(context: RootCaVaultContext, path: string): Promise<string[]> {
  const ids = await bao(context, 'list', path)
  if (!Array.isArray(ids) || !ids.every(isId)) {
    throw new Error(`OpenBao returned an invalid list for infra/${path}.`)
  }
  return ids
}

export async function readActiveRootCa(
  context: RootCaVaultContext,
  recoveryCertificate?: X509Certificate,
): Promise<X509Certificate | undefined> {
  const config = resultData(await bao(context, 'read', 'pki/config/issuers'))
  if (isId(config.default)) {
    const issuer = await readIssuer(context, config.default)
    return rootForComparison(issuer, recoveryCertificate)
  }
  if (config.default !== '') {
    throw new Error('OpenBao returned an invalid default PKI issuer.')
  }
  const issuers = await listIds(context, 'pki/issuers')
  if (issuers.length === 0) {
    if (!recoveryCertificate && (await listIds(context, 'pki/keys')).length > 0) {
      throw new Error('The OpenBao PKI mount contains keys without an issuer. Provide the matching recovery file before continuing.')
    }
    return undefined
  }
  // Allow a retry after the matching recovery bundle was imported but not yet activated.
  if (issuers.length === 1 && recoveryCertificate) {
    const issuer = await readIssuer(context, issuers[0])
    if (issuer.certificate.fingerprint256 === recoveryCertificate.fingerprint256) {
      return undefined
    }
  }
  throw new Error('The OpenBao PKI mount has issuers but no default. Select the intended issuer or supply its matching recovery file before continuing.')
}

export async function activateRootCa(
  context: RootCaVaultContext,
  certificate: X509Certificate,
  privateKeyPem: Buffer,
  expectedActive?: X509Certificate,
): Promise<X509Certificate> {
  validateRootCertificate(certificate)
  if (!certificate.checkPrivateKey(createPrivateKey(privateKeyPem))) {
    throw new Error('The recovery key does not match the root certificate.')
  }
  const current = await readActiveRootCa(context, certificate)
  if (current?.fingerprint256 === certificate.fingerprint256) {
    return current
  }
  if (current?.fingerprint256 !== expectedActive?.fingerprint256) {
    throw new Error('The active OpenBao root changed. Restart bootstrap to review the current fingerprints.')
  }

  const bundle = Buffer.concat([
    Buffer.from(`${certificate.toString()}\n`),
    privateKeyPem,
  ])
  let response: unknown
  try {
    response = await bao(context, 'write', 'pki/issuers/import/bundle', ['pem_bundle=-'], bundle)
  }
  finally {
    bundle.fill(0)
  }
  const { mapping } = resultData(response)
  const entries = isRecord(mapping)
    ? Object.entries(mapping)
    : []
  if (entries.length !== 1) {
    throw new Error('OpenBao did not identify a unique issuer for the recovery bundle.')
  }
  const [[issuerId, keyId]] = entries
  if (!isId(issuerId) || !isId(keyId)) {
    throw new Error('OpenBao did not associate the imported certificate with its private key.')
  }
  const issuer = await readIssuer(context, issuerId)
  if (issuer.keyId !== keyId || signingRoot(issuer).fingerprint256 !== certificate.fingerprint256) {
    throw new Error('The imported OpenBao issuer does not match the recovery bundle.')
  }

  // Import may select the first issuer or follow the latest issuer automatically.
  const afterImport = await readActiveRootCa(context, certificate)
  if (afterImport?.fingerprint256 === certificate.fingerprint256) {
    return afterImport
  }
  if (afterImport?.fingerprint256 !== expectedActive?.fingerprint256) {
    throw new Error('The active OpenBao root changed during import. Restart bootstrap before selecting an issuer.')
  }
  await bao(context, 'write', 'pki/config/issuers', [`default=${issuerId}`])
  const active = await readActiveRootCa(context)
  if (active?.fingerprint256 !== certificate.fingerprint256) {
    throw new Error('OpenBao did not activate the expected root certificate.')
  }
  return active
}
