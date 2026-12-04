import { join, resolve } from 'node:path'

export const ROOT_PATH = resolve(import.meta.dirname, '../../../../')

export function getInfraPath(infrastructureRootPath: string): string {
  return join(infrastructureRootPath, 'infra')
}

export function getDataPath(rootPath: string): string {
  return join(rootPath, 'data')
}

export function getLockPath(rootPath: string, name: string): string {
  if (!name || /[\\/:]/u.test(name)) {
    throw new Error(`Invalid lock name "${name}". Expected a single file name.`)
  }
  return resolve(getDataPath(rootPath), 'infra', 'locks', `${name}.lock`)
}

export function getEnvironmentPath(rootPath: string): string {
  return join(rootPath, 'environment')
}

export function getSecretsPath(rootPath: string): string {
  return join(rootPath, 'secrets')
}

export function getLogsPath(rootPath: string): string {
  return join(rootPath, 'logs')
}

export function getComposePath(infrastructureRootPath: string): string {
  return join(getInfraPath(infrastructureRootPath), 'compose', 'compose.yaml')
}

// eslint-disable-next-line ts/explicit-function-return-type
export function resolveServicePaths(serviceName: string) {
  return {
    getDataPath: (clusterRootPath: string) =>
      join(getDataPath(clusterRootPath), serviceName),

    getEnvironmentPath: (clusterRootPath: string) =>
      join(getEnvironmentPath(clusterRootPath), serviceName),

    getSecretsPath: (clusterRootPath: string) =>
      join(getSecretsPath(clusterRootPath), serviceName),

    getLogsPath: (clusterRootPath: string) =>
      join(getLogsPath(clusterRootPath), serviceName),
  }
}

export const INFRA_PATH = getInfraPath(ROOT_PATH)
export const DATA_PATH = getDataPath(ROOT_PATH)
export const ENVIRONMENT_PATH = getEnvironmentPath(ROOT_PATH)
export const SECRETS_PATH = getSecretsPath(ROOT_PATH)
export const LOGS_PATH = getLogsPath(ROOT_PATH)
export const COMPOSE_PATH = getComposePath(ROOT_PATH)
