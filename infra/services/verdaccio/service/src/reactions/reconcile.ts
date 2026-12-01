import type { OperationContext } from '@infra/core'
import type { VerdaccioConfigurationChangeReaction } from '../configuration/getConfigurationChangeReaction'
import { fileSha256 } from '@infra/fs'
import { start } from '../operations/start'
import { getConfigYamlPath } from '../paths'

export function createReconcileReaction(
  context: OperationContext,
  configSha256: string,
): VerdaccioConfigurationChangeReaction {
  return {
    type: 'reconcile',
    reason: 'Verdaccio needs to reach a healthy state with the desired configuration.',
    requiresConfirmation: false,
    backup: { type: 'none' },
    apply: async () => {
      if (await fileSha256(getConfigYamlPath(context.rootPath), context.signal) !== configSha256) {
        throw new Error('Published Verdaccio config.yaml does not match the prepared configuration.')
      }

      await start(context)
    },
  }
}
