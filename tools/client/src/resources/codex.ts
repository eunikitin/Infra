import type { ClientContext } from '../context'
import type { Change } from '../files'
import type { Document } from '../manifest'
import { join } from 'node:path'
import { parse, stringify } from 'smol-toml'
import { ClientError } from '../ClientError'
import { planWrite, readText } from '../files'
import { document, readJson } from '../manifest'

async function planCodexConfig(path: string, update: (config: Document) => void): Promise<Change[]> {
  const before = await readText(path)
  let config: ReturnType<typeof parse>
  try {
    config = parse(before?.replace(/^\uFEFF/, '') ?? '', { integersAsBigInt: 'asNeeded' })
  }
  catch {
    throw new ClientError('Invalid TOML in the LiteLLM Codex profile.')
  }
  const original = stringify(config)
  update(config)
  const updated = stringify(config)
  if (original === updated) {
    return []
  }
  return planWrite(path, before, `${updated.trimEnd()}\n`)
}

export async function planLiteLlm(context: ClientContext): Promise<Change[]> {
  const { directory, codexConfig, manifest, transport } = context
  const path = join(directory, 'codex-models.json')
  const [catalogBytes, before] = await Promise.all([
    transport.artifact(manifest.liteLlm.modelCatalog, 'Codex model catalog'),
    readText(path),
  ])
  const catalog = catalogBytes.toString('utf8')
  const { models } = document(readJson(catalog, 'Codex model catalog'), 'Codex model catalog')
  if (!Array.isArray(models) || models.length === 0) {
    throw new ClientError('The Codex model catalog has no models.')
  }
  const slugs = models.map((value: unknown) => {
    const { slug, supported_reasoning_levels: levels } = document(value, 'Codex model')
    if (typeof slug !== 'string' || !slug || !Array.isArray(levels)
      || levels.some(level => typeof document(level, 'Codex reasoning level').effort !== 'string')) {
      throw new ClientError('The Codex model catalog contains an invalid model.')
    }
    return slug
  })

  const profile = await planCodexConfig(codexConfig, (config) => {
    const providers = document(config.model_providers ?? {}, 'Codex model_providers')
    const provider = document(providers.litellm ?? {}, 'Codex LiteLLM provider')
    config.model = typeof config.model === 'string' && slugs.includes(config.model) ? config.model : slugs[0]
    config.model_provider = 'litellm'
    config.model_catalog_json = path
    config.model_providers = providers
    providers.litellm = {
      ...provider,
      name: 'LiteLLM',
      base_url: manifest.liteLlm.url.href.replace(/\/$/, ''),
      env_key: 'LITELLM_API_KEY',
      wire_api: 'responses',
      supports_websockets: false,
    }
  })
  return [...planWrite(path, before, catalog), ...profile]
}

export async function planMcp({ codexConfig, manifest, transport }: ClientContext): Promise<Change[] | null> {
  const prefix = 'infra-client-'
  const desired = new Map(await Promise.all(manifest.mcp.map(async ({ name, url, credentialVersion }) => {
    let token: string | undefined
    if (credentialVersion !== undefined) {
      const { token: value } = await transport.readSecret(manifest.openBao, `clients/mcp/${name}`, credentialVersion)
      if (typeof value !== 'string' || !/^[\x21-\x7e]+$/.test(value)) {
        throw new ClientError('OpenBao returned an invalid MCP bearer token.')
      }
      token = value
    }
    return [`${prefix}${name}`, { url: url.href, token }] as const
  })))

  const changes = await planCodexConfig(codexConfig, (config) => {
    if (config.mcp_servers === undefined && desired.size === 0) {
      return
    }
    const servers = document(config.mcp_servers ?? {}, 'Codex mcp_servers')
    for (const name of Object.keys(servers)) {
      if (name.startsWith(prefix) && !desired.has(name)) {
        delete servers[name]
      }
    }
    for (const [name, { url, token }] of desired) {
      const server = document(servers[name] ?? {}, 'Codex MCP server')
      const headers = document(server.http_headers ?? {}, 'Codex MCP http_headers')
      const envHeaders = document(server.env_http_headers ?? {}, 'Codex MCP env_http_headers')
      for (const header of [...Object.keys(headers), ...Object.keys(envHeaders)]) {
        if (header.toLowerCase() === 'authorization') {
          delete headers[header]
          delete envHeaders[header]
        }
      }
      if (token !== undefined) {
        headers.Authorization = `Bearer ${token}`
      }
      for (const field of ['command', 'args', 'env', 'env_vars', 'cwd', 'bearer_token_env_var']) {
        delete server[field]
      }
      server.url = url
      if (Object.keys(headers).length) {
        server.http_headers = headers
      }
      else {
        delete server.http_headers
      }
      if (Object.keys(envHeaders).length === 0) {
        delete server.env_http_headers
      }
      servers[name] = server
    }
    config.mcp_servers = servers
  })
  return changes.length === 0 && desired.size === 0 ? null : changes
}
