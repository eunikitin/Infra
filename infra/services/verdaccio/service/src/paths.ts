import { join, resolve } from 'node:path'
import { resolveServicePaths } from '@infra/core'

export const {
  getDataPath,
  getEnvironmentPath,
  getSecretsPath,
  getLogsPath,
} = resolveServicePaths('verdaccio')

export function getStoragePath(rootPath: string): string {
  return join(getDataPath(rootPath), 'storage')
}

export function getHtpasswdPath(rootPath: string): string {
  return join(getDataPath(rootPath), 'htpasswd')
}

export function getConfigYamlPath(rootPath: string): string {
  return join(getEnvironmentPath(rootPath), 'config.yaml')
}

export const PACKAGE_PATH = resolve(import.meta.dirname, '..')

export const BASE_CONFIG_YAML_PATH = join(
  PACKAGE_PATH,
  'configuration',
  'config.yaml',
)
