import type { OperationContext } from '@infra/core'
import type { ComposeOptions, ContainerInspection } from '@infra/docker'
import { stat } from 'node:fs/promises'
import process from 'node:process'
import { getComposePath, UnexpectedContainerCountError } from '@infra/core'
import { getComposeContainers, inspectContainers } from '@infra/docker'
import { getStoragePath } from '../paths'
import { storageOwner } from './storage'

export async function composeEnvironment(
  context: OperationContext,
  configSha256: string,
): Promise<NodeJS.ProcessEnv> {
  const environment: NodeJS.ProcessEnv = { INFRA_VERDACCIO_CONFIG_SHA256: configSha256 }
  if (process.platform !== 'win32') {
    const storage = await stat(getStoragePath(context.rootPath)).catch((error: NodeJS.ErrnoException) => {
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
    cwd: context.rootPath,
    signal: context.signal,
    composeFile: getComposePath(context.rootPath),
    profile: 'verdaccio',
    environment: {
      ...environment,
      COMPOSE_REMOVE_ORPHANS: 'false',
    },
  }
}

export async function getServiceHealth(context: OperationContext): Promise<{
  readonly running: boolean
  readonly ready: boolean
  readonly container: ContainerInspection | null
}> {
  const options = verdaccioComposeOptions(context)
  const ids = await getComposeContainers('verdaccio', options)

  if (ids.length > 1) {
    throw new UnexpectedContainerCountError('verdaccio', 1, ids.length)
  }

  const [container = null] = await inspectContainers(ids, options)

  const running = container?.status === 'running'
  const ready = running && container.healthcheck === 'healthy'

  return { running, ready, container }
}
