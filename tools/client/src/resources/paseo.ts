import type { ClientContext } from '../context'
import type { Change } from '../files'
import { execFile } from 'node:child_process'
import { lstat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { ClientError } from '../ClientError'
import { jsonObject, planWrite, readText, updateAssignments } from '../files'
import { document, kvVersion, readJson } from '../manifest'

const run = promisify(execFile)

async function checkWorkspaceEnv(path: string): Promise<void> {
  const file = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') {
      throw error
    }
    return undefined
  })
  if (file && !file.isFile()) {
    throw new ClientError('A Paseo workspace .env must be a regular file.')
  }
  try {
    await run('git', ['check-ignore', '-q', '--', '.env'], { cwd: dirname(path), windowsHide: true })
  }
  catch {
    throw new ClientError('Each configured Paseo checkout must ignore its untracked .env in Git.')
  }
}

export async function planPaseo(context: ClientContext): Promise<Change[]> {
  const { manifest, transport, paseoHome, codexConfig, caPath, workspaces } = context
  const workspaceFiles = workspaces.map(({ consumer, directory }) => ({ consumer, path: join(directory, '.env') }))
  await Promise.all(workspaceFiles.map(({ path }) => checkWorkspaceEnv(path)))
  const { keyCatalog, defaultConsumer } = manifest.paseo
  const consumers = new Set(workspaces.map(workspace => workspace.consumer))
  if (defaultConsumer !== undefined) {
    consumers.add(defaultConsumer)
  }
  const keys = new Map<string, string>()
  if (consumers.size > 0) {
    const data = await transport.artifact(keyCatalog, 'LiteLLM consumer catalog')
    const catalog = document(readJson(data.toString('utf8'), 'LiteLLM consumer catalog'), 'LiteLLM consumer catalog')
    const entries = document(catalog.virtual_keys, 'LiteLLM virtual_keys')
    const versions = [...consumers].map((consumer) => {
      if (!Object.hasOwn(entries, consumer)) {
        throw new ClientError(`LiteLLM consumer ${consumer} is absent from the catalog.`)
      }
      const entry = document(entries[consumer], 'LiteLLM consumer')
      return { consumer, version: kvVersion(entry.secret_version, 'LiteLLM secret_version') }
    })
    await Promise.all(versions.map(async ({ consumer, version }) => {
      const { value } = await transport.readSecret(manifest.openBao, `litellm/keys/${consumer}`, version)
      if (typeof value !== 'string' || !/^sk-[A-Za-z\d_-]{32,}$/.test(value)) {
        throw new ClientError(`OpenBao returned an invalid LiteLLM key for ${consumer}.`)
      }
      keys.set(consumer, value)
    }))
  }

  const changes: Change[] = []
  for (const { consumer, path } of workspaceFiles) {
    const before = await readText(path)
    const key = keys.get(consumer)!
    const after = updateAssignments(before ?? '', new Map([['LITELLM_API_KEY', key]]))
    changes.push(...planWrite(path, before, after).map(change => async () => {
      await checkWorkspaceEnv(path)
      await change()
    }))
  }

  const path = join(paseoHome, 'config.json')
  const before = await readText(path)
  const config = jsonObject(before, 'Paseo config.json')
  const original = JSON.stringify(config)
  config.version ??= 1
  const agents = document(config.agents ?? {}, 'Paseo agents')
  const providers = document(agents.providers ?? {}, 'Paseo providers')
  const provider = document(providers['codex-litellm'] ?? {}, 'Paseo codex-litellm')
  const env = document(provider.env ?? {}, 'Paseo provider env')
  env.CODEX_HOME = dirname(codexConfig)
  env.CODEX_CA_CERTIFICATE = caPath
  if (defaultConsumer === undefined) {
    delete env.LITELLM_API_KEY
  }
  else {
    env.LITELLM_API_KEY = keys.get(defaultConsumer)
  }
  providers['codex-litellm'] = { ...provider, extends: 'codex', label: provider.label ?? 'Codex (LiteLLM)', env }
  agents.providers = providers
  config.agents = agents
  if (original !== JSON.stringify(config)) {
    changes.push(...planWrite(path, before, `${JSON.stringify(config, null, 2)}\n`))
  }
  return changes
}
