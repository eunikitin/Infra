import type { ConfigurationChangeReaction, ConfigurationChanges, OperationContext } from '@infra/core'
import { composeEnvironment, inspectVerdaccio, runVerdaccioCompose } from '../lib/compose'
import { configurationSha256, readConfigurationSha256 } from '../lib/configuration'
import { start } from '../operations/start'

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

  const configSha256 = configurationSha256(configuration.after)
  const environment = await composeEnvironment(context, configSha256)
  const [hashes, { ready, containers }] = await Promise.all([
    runVerdaccioCompose(context, ['config', '--hash=verdaccio'], environment),
    inspectVerdaccio(context),
  ])
  const composeHash = /^verdaccio\s+([a-f0-9]{64})$/u.exec(hashes.trim())?.[1]
  if (!composeHash) {
    throw new Error('Could not determine the Verdaccio Compose configuration hash.')
  }

  const matches = ready && containers.every(container =>
    container.configSha256 === configSha256 && container.composeHash === composeHash,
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
      if (await readConfigurationSha256(context) !== configSha256) {
        throw new Error('Published Verdaccio config.yaml does not match the prepared configuration.')
      }
      await start(context)
    },
  }
}
