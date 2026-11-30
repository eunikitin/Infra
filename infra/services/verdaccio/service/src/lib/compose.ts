import { getComposePath, type OperationContext } from '@infra/core'
import type { ComposeOptions, ContainerInspection } from '@infra/docker'
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import process from 'node:process'
import { getComposeContainers, inspectContainers } from '@infra/docker'
import { getStoragePath } from '../paths'
import { storageOwner } from './storage'

export async function composeEnvironment(
  context: OperationContext,
  configSha256: string,
): Promise<NodeJS.ProcessEnv> {
  const environment: NodeJS.ProcessEnv = { INFRA_VERDACCIO_CONFIG_SHA256: configSha256 }
  if (process.platform !== 'win32') {
    const storage = await stat(getStoragePath(context.paths.root)).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') {
        throw error
      }
      return undefined
    })
    if (storage) {
      const { uid, gid } = storageOwner(storage)
      environment.INFRA_VERDACCIO_USER = `${uid}:${gid}`
    }
  }
  return environment
}

export function verdaccioComposeOptions(
  context: OperationContext,
  environment?: NodeJS.ProcessEnv,
): ComposeOptions {
  return {
    cwd: context.paths.root,
    signal: context.signal,
    composeFile: getComposePath(context.paths.root),
    profile: 'verdaccio',
    environment: {
      ...environment,
      COMPOSE_REMOVE_ORPHANS: 'false',
    },
  }
}

export async function inspectVerdaccio(context: OperationContext): Promise<{
  readonly running: boolean
  readonly ready: boolean
  readonly containers: readonly ContainerInspection[]
}> {
  const options = verdaccioComposeOptions(context)
  const ids = await getComposeContainers('verdaccio', options)
  const containers = await inspectContainers(ids, options)
  const running = containers.length > 0 && containers.every(container => container.status === 'running')
  const ready = running && containers.every(container => container.healthcheck === 'healthy')
  return { running, ready, containers }
}
