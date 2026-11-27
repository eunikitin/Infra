import type { OperationContext } from '@infra/core'
import { Buffer } from 'node:buffer'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { get } from 'node:https'
import { join } from 'node:path'
import process from 'node:process'
import { json } from 'node:stream/consumers'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { bao, createSecret, isRecord, resultData } from '@infra/service-openbao'

const executeFile = promisify(execFile)
const projectIdPattern = /^[a-z0-9][a-z0-9_-]{0,62}$/

interface ProjectKeys {
  publicKey: string
  secretKey: string
}

async function readLangfuseProjects({ rootDir }: OperationContext): Promise<Record<string, string>> {
  const catalog: unknown = JSON.parse(await readFile(join(rootDir, 'infra/environment/langfuse/projects.json'), 'utf8'))
  if (!isRecord(catalog) || !Object.entries(catalog).every(([id, name]) => (
    projectIdPattern.test(id) && typeof name === 'string' && name.trim() !== '' && !/[\0\r\n]/.test(name)
  ))) {
    throw new Error('Invalid Langfuse project catalog.')
  }
  return catalog as Record<string, string>
}

async function readInventory(context: OperationContext): Promise<{ projects: string[], keys: Record<string, string | null> }> {
  // The OSS management API cannot check a project whose ingestion credentials are missing.
  const { stdout } = await executeFile('docker', [
    'compose',
    '-f',
    join(context.rootDir, 'infra/compose/compose.yaml'),
    '--profile',
    'langfuse',
    'exec',
    '-T',
    'langfuse-postgres',
    'psql',
    '-X',
    '-U',
    'langfuse',
    '-d',
    'langfuse',
    '-Atqc',
    `SELECT json_build_object(
      'projects', (SELECT coalesce(json_agg(id), '[]'::json) FROM projects),
      'keys', (SELECT coalesce(json_object_agg(public_key, project_id), '{}'::json) FROM api_keys)
    )`,
  ], { cwd: context.rootDir, windowsHide: true }).catch(() => {
    throw new Error('Could not check the Langfuse project and key inventory.')
  })
  return JSON.parse(stdout)
}

async function verifyLangfuseProjectKeys(context: OperationContext, id: string, keys: ProjectKeys): Promise<void> {
  const ca = await readFile(join(context.rootDir, 'data/pki/trust/root_ca.crt'))
  const body: unknown = await new Promise((resolve, reject) => {
    get({
      hostname: '127.0.0.1',
      port: 443,
      servername: 'langfuse.lan',
      path: '/api/public/projects',
      ca,
      signal: AbortSignal.timeout(4_000),
      headers: {
        Host: 'langfuse.lan',
        Authorization: `Basic ${Buffer.from(`${keys.publicKey}:${keys.secretKey}`).toString('base64')}`,
      },
    }, (response) => {
      if (response.statusCode === 200) {
        void json(response).then(resolve, reject)
      }
      else {
        response.resume()
        resolve(undefined)
      }
    }).once('error', reject)
  }).catch(() => undefined)
  if (!isRecord(body) || !Array.isArray(body.data) || body.data.length !== 1
    || !isRecord(body.data[0]) || body.data[0].id !== id) {
    throw new Error(`The OpenBao ingestion keys do not authenticate to Langfuse project ${id}.`)
  }
}

function parseKeys(id: string, record: Record<string, unknown>): ProjectKeys {
  const { public_key: publicKey, secret_key: secretKey } = record
  if (typeof publicKey !== 'string' || !/^pk-lf-\S+$/.test(publicKey)
    || typeof secretKey !== 'string' || !/^sk-lf-\S+$/.test(secretKey)) {
    throw new Error(`Invalid OpenBao ingestion keys for Langfuse project ${id}.`)
  }
  return { publicKey, secretKey }
}

async function readProjectKeys(context: OperationContext, vaultToken: string, id: string): Promise<ProjectKeys | undefined> {
  const vault = { ...context, namespace: 'infra', vaultToken }
  const record = await bao(vault, 'read-if-present', `kv/data/langfuse/projects/${id}`)
  if (record === undefined) {
    return undefined
  }
  const { data, metadata } = resultData(record)
  if (!isRecord(data) || !isRecord(metadata) || metadata.version !== 1) {
    throw new Error(`OpenBao ingestion keys for Langfuse project ${id} do not match the configured KV version 1.`)
  }
  return parseKeys(id, data)
}

export async function readLangfuseIngestionProjects(context: OperationContext, vaultToken: string, managed: ReadonlySet<string>): Promise<Record<string, { name: string, ingestion_configured: boolean }>> {
  const projects = await readLangfuseProjects(context)
  const entries = await Promise.all(Object.entries(projects).map(async ([id, name]) => {
    const keys = await readProjectKeys(context, vaultToken, id)
    const alreadyManaged = managed.has(id)
    if (keys === undefined && alreadyManaged) {
      throw new Error(`Restore the OpenBao ingestion keys for Langfuse project ${id}.`)
    }
    const available = keys !== undefined && (alreadyManaged || await verifyLangfuseProjectKeys(context, id, keys).then(
      () => true,
      () => {
        process.stderr.write(`Langfuse ingestion for project ${id} awaits verification against the Langfuse API.\n`)
        return false
      },
    ))
    return [
      id,
      { name, ingestion_configured: available },
    ] as const
  }))
  return Object.fromEntries(entries)
}

async function initializeProject(
  context: OperationContext,
  id: string,
  projectName: string,
  keys: ProjectKeys,
  runtime: NodeJS.ProcessEnv,
): Promise<void> {
  const environment = {
    LANGFUSE_INIT_PROJECT_ID: id,
    LANGFUSE_INIT_PROJECT_NAME: projectName,
    LANGFUSE_INIT_PROJECT_PUBLIC_KEY: keys.publicKey,
    LANGFUSE_INIT_PROJECT_SECRET_KEY: keys.secretKey,
    LANGFUSE_AUTO_POSTGRES_MIGRATION_DISABLED: 'true',
    LANGFUSE_AUTO_CLICKHOUSE_MIGRATION_DISABLED: 'true',
    NEXT_MANUAL_SIG_HANDLE: '',
  }
  const { stdout } = await executeFile('docker', [
    'compose',
    '-f',
    join(context.rootDir, 'infra/compose/compose.yaml'),
    'run',
    '--detach',
    '--rm',
    '--no-deps',
    ...Object.keys(environment).flatMap(name => ['--env', name]),
    'langfuse-web',
  ], {
    cwd: context.rootDir,
    windowsHide: true,
    env: {
      ...process.env,
      ...runtime,
      ...environment,
      COMPOSE_REMOVE_ORPHANS: 'false',
    },
  }).catch(() => {
    throw new Error(`Could not start the Langfuse headless initializer for ${id}.`)
  })
  const container = stdout.trim()
  if (!/^[a-f0-9]{64}$/.test(container)) {
    throw new Error(`Could not identify the Langfuse initializer container for ${id}.`)
  }
  try {
    const deadline = performance.now() + 45_000
    do {
      if ((await readInventory(context)).keys[keys.publicKey] === id) {
        await verifyLangfuseProjectKeys(context, id, keys)
        return
      }
      await delay(1_000)
    } while (performance.now() < deadline)
    throw new Error(`The Langfuse initializer did not register the OpenBao keys for ${id}.`)
  }
  finally {
    await executeFile('docker', ['stop', '--time', '5', container], { windowsHide: true }).catch(() => undefined)
  }
}

export async function configureLangfuseProjects(
  context: OperationContext,
  vaultToken: string,
  runtime: NodeJS.ProcessEnv,
): Promise<void> {
  const projects = await readLangfuseProjects(context)
  const vault = { ...context, namespace: 'infra', vaultToken }
  for (const [id, name] of Object.entries(projects)) {
    const path = `kv/data/langfuse/projects/${id}`
    const inventory = await readInventory(context)
    const existing = await readProjectKeys(context, vaultToken, id)
    if (!existing && (inventory.projects.includes(id)
      || await bao(vault, 'read-if-present', `kv/metadata/langfuse/projects/${id}`) !== undefined)) {
      throw new Error(`Restore the ingestion keys for existing Langfuse project ${id} from OpenBao recovery.`)
    }
    const keys = existing ?? parseKeys(id, await createSecret(vault, path, {
      public_key: `pk-lf-${randomUUID()}`,
      secret_key: `sk-lf-${randomUUID()}`,
    }))
    if (inventory.keys[keys.publicKey] === id) {
      await verifyLangfuseProjectKeys(context, id, keys)
      continue
    }
    if (Object.hasOwn(inventory.keys, keys.publicKey) || Object.values(inventory.keys).includes(id)) {
      throw new Error(`Langfuse and OpenBao disagree on the registered ingestion key for ${id}.`)
    }
    await initializeProject(context, id, name, keys, runtime)
  }
}
