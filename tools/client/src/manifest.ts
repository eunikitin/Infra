import { isIP } from 'node:net'
import { ClientError } from './ClientError'

export type Document = Record<string, unknown>

function isDocument(value: unknown): value is Document {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function document(value: unknown, field: string): Document {
  if (!isDocument(value)) {
    throw new ClientError(`Expected an object in ${field}.`)
  }
  return value
}

export function readJson(text: string, label: string): unknown {
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''))
  }
  catch {
    throw new ClientError(`Invalid JSON in ${label}.`)
  }
}

export function httpsUrl(value: unknown, field: string, base?: URL): URL {
  if (typeof value === 'string' && value.trim() === value && value.length > 0) {
    const url = URL.parse(value, base)
    if (url?.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash) {
      return url
    }
  }
  throw new ClientError(`Expected a credential-free HTTPS URL in ${field}.`)
}

export function endpoint(base: URL, relative: string): URL {
  const directory = new URL(base)
  directory.pathname = `${base.pathname.replace(/\/$/, '')}/`
  return new URL(relative, directory)
}

export function identifier(value: unknown, field: string): string {
  if (typeof value !== 'string' || !/^[a-z\d][a-z\d_.-]{0,62}$/i.test(value)) {
    throw new ClientError(`Invalid identifier in ${field}.`)
  }
  return value
}

export function kvVersion(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) {
    throw new ClientError(`Expected a positive KV version in ${field}.`)
  }
  return value
}

export interface Manifest {
  serverAddress: string
  rootCa: { certificate: URL, fingerprint: URL }
  hosts: URL
  openBao: URL
  liteLlm: { url: URL, modelCatalog: URL }
  paseo: { keyCatalog: URL, defaultConsumer?: string }
  verdaccio: { url: URL, scopes: string[], account: 'infra-reader' | 'infra-publisher' }
  mcp: { name: string, url: URL, credentialVersion?: number }[]
  langfuse?: { url: URL, project: string, credentialVersion: number }
}

/**
 * Version 1 uses HTTPS and same-origin public artifacts. Publish hosts.example,
 * root_ca.crt (or root_ca.cer), root_ca.sha256, codex-models.json and
 * keys.auto.tfvars.json at the URLs referenced here. liteLlm.url is the Responses
 * API base including /v1. verdaccio.scopes lists the registry scopes for this client.
 * An MCP entry with credentialVersion uses the token field of kv/clients/mcp/<name>.
 * Langfuse is optional and uses the selected project's versioned ingestion keys.
 */
export function parseManifest(input: unknown, url: URL): Manifest {
  const manifest = document(input, 'manifest')
  if (manifest.version !== 1) {
    throw new ClientError('Unsupported client manifest version.')
  }

  function artifact(value: unknown, field: string): URL {
    const address = httpsUrl(value, field, url)
    if (address.origin !== url.origin) {
      throw new ClientError(`Expected a URL on the manifest origin in ${field}.`)
    }
    return address
  }

  const { serverAddress } = manifest
  if (typeof serverAddress !== 'string' || !isIP(serverAddress) || serverAddress.includes('%')
    || localHost(isIP(serverAddress) === 6 ? new URL(`https://[${serverAddress}]/`).hostname : serverAddress)) {
    throw new ClientError('Expected a LAN IP address in serverAddress.')
  }

  const rootCa = document(manifest.rootCa, 'rootCa')
  const liteLlm = document(manifest.liteLlm, 'liteLlm')
  const paseo = document(manifest.paseo, 'paseo')
  const verdaccio = document(manifest.verdaccio, 'verdaccio')
  const account = verdaccio.access === 'publish' ? 'infra-publisher' : 'infra-reader'
  if (verdaccio.access !== undefined && verdaccio.access !== 'read' && verdaccio.access !== 'publish') {
    throw new ClientError('Expected read or publish in verdaccio.access.')
  }
  const scopes = verdaccio.scopes
  if (!Array.isArray(scopes) || scopes.length === 0 || scopes.some(scope => typeof scope !== 'string' || !/^@[a-z\d][a-z\d._-]*$/.test(scope))) {
    throw new ClientError('Expected npm scopes in verdaccio.scopes.')
  }

  const mcp = Object.entries(document(manifest.mcp ?? {}, 'mcp')).map(([name, configuration]) => {
    const settings = document(configuration, 'mcp server')
    if (!/^[a-z\d][a-z\d_-]{0,47}$/i.test(name)) {
      throw new ClientError('Invalid MCP server name.')
    }
    return {
      name,
      url: serviceUrl(settings.url, 'mcp.url'),
      credentialVersion: settings.credentialVersion === undefined
        ? undefined
        : kvVersion(settings.credentialVersion, 'mcp.credentialVersion'),
    }
  })
  const langfuse = manifest.langfuse === undefined ? undefined : document(manifest.langfuse, 'langfuse')

  return {
    serverAddress,
    rootCa: {
      certificate: artifact(rootCa.certificate, 'rootCa.certificate'),
      fingerprint: artifact(rootCa.fingerprint, 'rootCa.fingerprint'),
    },
    hosts: artifact(manifest.hosts, 'hosts'),
    openBao: serviceUrl(manifest.openBao, 'openBao'),
    liteLlm: {
      url: serviceUrl(liteLlm.url, 'liteLlm.url'),
      modelCatalog: artifact(liteLlm.modelCatalog, 'liteLlm.modelCatalog'),
    },
    paseo: {
      keyCatalog: artifact(paseo.keyCatalog, 'paseo.keyCatalog'),
      defaultConsumer: paseo.defaultConsumer === undefined ? undefined : identifier(paseo.defaultConsumer, 'paseo.defaultConsumer'),
    },
    verdaccio: {
      url: endpoint(serviceUrl(verdaccio.url, 'verdaccio.url'), './'),
      scopes: [...new Set<string>(scopes)],
      account,
    },
    mcp,
    langfuse: langfuse && {
      url: serviceUrl(langfuse.url, 'langfuse.url'),
      project: identifier(langfuse.project, 'langfuse.project'),
      credentialVersion: kvVersion(langfuse.credentialVersion, 'langfuse.credentialVersion'),
    },
  }
}

function serviceUrl(value: unknown, field: string): URL {
  const url = httpsUrl(value, field)
  if (localHost(url.hostname)) {
    throw new ClientError(`Expected a remote service URL in ${field}.`)
  }
  return url
}

function localHost(hostname: string): boolean {
  return /(?:^|\.)localhost\.?$/i.test(hostname) || /^127\./.test(hostname)
    || /^(?:0\.0\.0\.0|\[::(?:1|ffff:(?:7f[0-9a-f]{2}:[0-9a-f]{1,4}|0:0))?\])$/i.test(hostname)
}
