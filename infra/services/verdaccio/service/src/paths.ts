import type { OperationContext } from '@infra/core'
import { join } from 'node:path'

export function getConfigYamlPath(context: OperationContext): string {
  return join(context.paths.environment, 'verdaccio', 'config.yaml')
}

export function getHtpasswdPath(context: OperationContext): string {
  return join(context.paths.data, 'verdaccio', 'htpasswd')
}
