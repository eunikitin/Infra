import type { OperationContext } from '@infra/core'
import { join, resolve } from 'node:path'
import { resolveServicePaths } from '@infra/core'

function getDataPath({ clusterRootPath, serviceName }: OperationContext): string {
  return resolveServicePaths(serviceName).getDataPath(clusterRootPath)
}

export function getStoragePath(context: OperationContext): string {
  return join(getDataPath(context), 'storage')
}

export function getHtpasswdPath(context: OperationContext): string {
  return join(getDataPath(context), 'htpasswd')
}

export function getConfigYamlPath({ clusterRootPath, serviceName }: OperationContext): string {
  return join(resolveServicePaths(serviceName).getEnvironmentPath(clusterRootPath), 'config.yaml')
}

export const PACKAGE_PATH = resolve(import.meta.dirname, '..')

export const BASE_CONFIG_YAML_PATH = join(
  PACKAGE_PATH,
  'configuration',
  'config.yaml',
)
