import type { ConfigurationChangeReaction, OperationContext } from '@infra/core'
import { readFile } from 'node:fs/promises'
import { composeEnvironment, runVerdaccioCompose } from '../lib/compose'
import { configurationPath, configurationSha256 } from '../lib/configuration'
import { health } from './health'
import { start } from './start'

export type ConfigurationChange
  = | { readonly type: 'added', readonly after: string }
    | { readonly type: 'modified' | 'unchanged', readonly before: string, readonly after: string }

export interface VerdaccioConfigurationChangeReaction extends ConfigurationChangeReaction {
  type: 'none' | 'reconcile'
  requiresConfirmation: false
}

export async function compareConfiguration(
  context: OperationContext,
  files: ReadonlyMap<string, string>,
): Promise<ConfigurationChange> {
  const after = files.get('config.yaml')
  if (after === undefined) {
    throw new Error('Expected generated Verdaccio config.yaml.')
  }

  try {
    const before = await readFile(configurationPath(context), { encoding: 'utf8', signal: context.signal })
    const type = before === after
      ? 'unchanged'
      : 'modified'
    return { type, before, after }
  }
  catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return { type: 'added', after }
    }
    throw error
  }
}

export async function getConfigurationChangeReaction(
  context: OperationContext,
  { changes }: { readonly changes: ConfigurationChange },
): Promise<VerdaccioConfigurationChangeReaction> {
  const configSha256 = configurationSha256(changes.after)
  const environment = await composeEnvironment(context, configSha256)
  const [hashes, containers] = await Promise.all([
    runVerdaccioCompose(context, ['config', '--hash=verdaccio'], environment),
    health(context),
  ])
  const composeHash = /^verdaccio\s+([a-f0-9]{64})$/u.exec(hashes.trim())?.[1]
  if (!composeHash) {
    throw new Error('Could not determine the Verdaccio Compose configuration hash.')
  }

  const matches = containers.length > 0 && containers.every(container =>
    container.status === 'running'
    && container.healthcheck === 'healthy'
    && container.configSha256 === configSha256
    && container.composeHash === composeHash,
  )
  if (matches) {
    return {
      type: 'none',
      requiresConfirmation: false,
      backup: { type: 'none' },
      apply: async () => {},
    }
  }

  return {
    type: 'reconcile',
    reason: 'Verdaccio needs to reach a healthy state with the desired configuration.',
    requiresConfirmation: false,
    backup: { type: 'none' },
    apply: () => start(context, { expectedConfigSha256: configSha256 }),
  }
}
