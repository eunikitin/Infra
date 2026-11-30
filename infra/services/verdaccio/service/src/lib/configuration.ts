import type { OperationContext } from '@infra/core'
import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'

export function configurationPath(context: OperationContext): string {
  return join(context.paths.environment, 'verdaccio', 'config.yaml')
}

export function configurationSha256(config: string | Uint8Array): string {
  return createHash('sha256').update(config).digest('hex')
}

export async function readConfigurationSha256(context: OperationContext): Promise<string> {
  const config = await readFile(configurationPath(context), { signal: context.signal })
  return configurationSha256(config)
}

export async function requireFile(path: string): Promise<void> {
  const details = await stat(path)
  if (!details.isFile() || details.size === 0) {
    throw new Error(`Expected a non-empty Verdaccio file at ${path}.`)
  }
}
