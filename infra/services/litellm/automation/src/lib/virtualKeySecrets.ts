import type { OperationContext } from '@infra/core'
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { bao, createSecret, isRecord, resultData } from '@infra/service-openbao'

const consumerNamePattern = /^[A-Z0-9][\w.-]*$/i
const gatewayKeyPattern = /^sk-[\w-]{32,}$/

async function readConfiguredVersions(configPath: string): Promise<{ consumer: string, version: number }[]> {
  const contents = await readFile(configPath, 'utf8')
  let config: unknown
  try {
    config = JSON.parse(contents)
  }
  catch {
    throw new Error('The LiteLLM gateway key configuration is not valid JSON.')
  }
  if (!isRecord(config) || !isRecord(config.virtual_keys)) {
    throw new Error('The LiteLLM gateway key configuration must contain a virtual_keys object.')
  }
  return Object.entries(config.virtual_keys).map(([consumer, entry]) => {
    if (!consumerNamePattern.test(consumer)) {
      throw new Error('The LiteLLM gateway key configuration contains an invalid consumer name.')
    }
    const version = isRecord(entry)
      ? entry.secret_version
      : undefined
    if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) {
      throw new Error(`The LiteLLM gateway key for ${consumer} requires a positive KV version.`)
    }
    return { consumer, version }
  })
}

export async function ensureLiteLlmVirtualKeySecrets(
  { rootDir }: OperationContext,
  vaultToken: string,
  configPath: string,
  managedConsumers: ReadonlySet<string>,
): Promise<void> {
  const configuredKeys = await readConfiguredVersions(configPath)
  const vault = { rootDir, namespace: 'infra', vaultToken }

  for (const { consumer, version } of configuredKeys) {
    const keyPath = `litellm/keys/${consumer}`
    const dataPath = `kv/data/${keyPath}`
    const query = [`version=${version}`]
    let response = await bao(vault, 'read-if-present', dataPath, query)
    if (response === undefined && version === 1 && !managedConsumers.has(consumer)
      && (await bao(vault, 'read-if-present', `kv/metadata/${keyPath}`)) === undefined) {
      await createSecret(vault, dataPath, { value: `sk-${randomBytes(32).toString('hex')}` })
      response = await bao(vault, 'read-if-present', dataPath, query)
    }
    if (response === undefined) {
      throw new Error(`Restore OpenBao version ${version} for the LiteLLM gateway key ${consumer}.`)
    }
    const { data, metadata } = resultData(response)
    if (!isRecord(metadata) || metadata.version !== version || !isRecord(data)
      || typeof data.value !== 'string' || !gatewayKeyPattern.test(data.value)) {
      throw new Error(`Invalid OpenBao version ${version} for the LiteLLM gateway key ${consumer}.`)
    }
  }
}
