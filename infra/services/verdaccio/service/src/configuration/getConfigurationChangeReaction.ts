import type { ConfigurationChangeReaction, ConfigurationChanges, OperationContext } from '@infra/core'
import { getComposeConfigHash } from '@infra/docker'
import { fileSha256, sha256 } from '@infra/fs'
import { composeEnvironment, inspectVerdaccio, verdaccioComposeOptions } from '../lib/compose'
import { start } from '../operations/start'
import { getConfigYamlPath } from '../paths'

export interface VerdaccioConfigurationChangeReaction extends ConfigurationChangeReaction {
  type: 'none' | 'reconcile'
  requiresConfirmation: false
}

export async function getConfigurationChangeReaction(
  context: OperationContext,
  { changes }: { readonly changes: ConfigurationChanges },
): Promise<VerdaccioConfigurationChangeReaction> {
  const configuration = changes.get('config.yaml')
  if (!configuration || configuration.type === 'deleted') {
    throw new Error('Expected generated Verdaccio config.yaml.')
  }

  const configSha256 = sha256(configuration.after)
  const environment = await composeEnvironment(context, configSha256)
  const [composeHash, { ready, containers }] = await Promise.all([
    getComposeConfigHash('verdaccio', verdaccioComposeOptions(context, environment)),
    inspectVerdaccio(context),
  ])

  const matches = ready && containers.every(container =>
    container.labels['infra.verdaccio.config-sha256'] === configSha256
    && container.labels['com.docker.compose.config-hash'] === composeHash,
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
    apply: async () => {
      if (await fileSha256(getConfigYamlPath(context.paths.root), context.signal) !== configSha256) {
        throw new Error('Published Verdaccio config.yaml does not match the prepared configuration.')
      }
      await start(context)
    },
  }
}
