import type { OperationContext } from '@infra/core'
import { createHash } from 'node:crypto'
import { join } from 'node:path'

export function configurationPath(context: OperationContext): string {
  return join(context.paths.environment, 'verdaccio', 'config.yaml')
}

export function configurationSha256(config: string | Uint8Array): string {
  return createHash('sha256').update(config).digest('hex')
}
