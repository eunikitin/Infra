import type { Manifest } from './manifest'
import type { Transport } from './transport'
import { Buffer } from 'node:buffer'
import { X509Certificate } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { ClientError } from './ClientError'
import { jsonObject, readText } from './files'
import { document, httpsUrl, identifier, parseManifest, readJson } from './manifest'
import { createTransport } from './transport'

export interface ClientContext {
  directory: string
  paseoHome: string
  codexConfig: string
  npmConfig: string
  caPath: string
  previousCaPath: string
  workspaces: { consumer: string, directory: string }[]
  manifest: Manifest
  transport: Transport
}

export function clientDirectory(): string {
  if (process.platform !== 'win32') {
    throw new ClientError('Infra Client requires Windows.')
  }
  if (!process.env.LOCALAPPDATA) {
    throw new ClientError('Windows LOCALAPPDATA is unavailable.')
  }
  return join(process.env.LOCALAPPDATA, 'Infra', 'client')
}

export function rootCertificate(data: Buffer, fingerprint?: string): X509Certificate {
  try {
    const text = data.toString('ascii').trim()
    const isPem = /^-----BEGIN CERTIFICATE-----\r?\n[A-Z\d+/=\r\n]+\r?\n-----END CERTIFICATE-----$/i.test(text)
    const certificate = new X509Certificate(isPem ? text : data)
    if ((!isPem && !certificate.raw.equals(data)) || !certificate.ca
      || !certificate.checkIssued(certificate) || !certificate.verify(certificate.publicKey)) {
      throw new Error()
    }
    if (fingerprint !== undefined && certificate.fingerprint256.replaceAll(':', '').toLowerCase() !== fingerprint) {
      throw new Error()
    }
    const now = Date.now()
    if (fingerprint !== undefined && (now < certificate.validFromDate.getTime() || now > certificate.validToDate.getTime())) {
      throw new Error()
    }
    return certificate
  }
  catch {
    throw new ClientError('Expected a valid self-signed root CA matching its SHA-256 fingerprint.')
  }
}

export async function loadContext(directory: string): Promise<ClientContext> {
  const caPath = join(directory, 'root_ca.crt')
  const previousCaPath = join(directory, 'previous_root_ca.crt')
  const [connectionText, caText, previousCa] = await Promise.all([
    readText(join(directory, 'connection.json')),
    readText(caPath),
    readText(previousCaPath),
  ])
  if (connectionText === undefined || caText === undefined) {
    throw new ClientError('Run bootstrap.ps1 to enroll this workstation.')
  }
  const connection = jsonObject(connectionText, 'connection.json')
  const manifestUrl = httpsUrl(connection.manifestUrl, 'connection.json manifestUrl')
  const transport = createTransport(
    rootCertificate(Buffer.from(caText)).toString(),
    previousCa === undefined ? undefined : rootCertificate(Buffer.from(previousCa)).toString(),
  )
  const data = await transport.artifact(manifestUrl, 'client manifest')
  const paseoHome = process.env.PASEO_HOME || join(homedir(), '.paseo')
  const workspaceEntries = document(connection.paseoWorkspaces ?? {}, 'connection.json paseoWorkspaces')
  const registered = new Set<string>()
  const workspaces = Object.entries(workspaceEntries).map(([name, directory]) => {
    const consumer = identifier(name, 'paseoWorkspaces consumer')
    if (typeof directory !== 'string' || !/^(?:[a-z]:[\\/]|\\\\)/i.test(directory)) {
      throw new ClientError('Paseo workspace paths must be absolute.')
    }
    const normalized = join(directory)
    if (registered.has(normalized.toLowerCase())) {
      throw new ClientError('Assign one LiteLLM consumer to each Paseo workspace.')
    }
    registered.add(normalized.toLowerCase())
    return { consumer, directory: normalized }
  })

  return {
    directory,
    paseoHome,
    codexConfig: join(paseoHome, 'codex-litellm', 'config.toml'),
    npmConfig: process.env.NPM_CONFIG_USERCONFIG || join(homedir(), '.npmrc'),
    caPath,
    previousCaPath,
    workspaces,
    manifest: parseManifest(readJson(data.toString('utf8'), 'manifest'), manifestUrl),
    transport,
  }
}
