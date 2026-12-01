import type { ConfigurationChangeReaction, ConfigurationChanges, OperationContext } from '@infra/core'
import { createReconcileReaction } from '../reactions'
import { getActualState, getDesiredState, matchesDesiredState } from '../state'

export interface VerdaccioConfigurationChangeReaction extends ConfigurationChangeReaction {
  type: 'none' | 'reconcile'
  requiresConfirmation: false
}

export async function getConfigurationChangeReaction(
  context: OperationContext,
  { changes }: { readonly changes: ConfigurationChanges },
): Promise<VerdaccioConfigurationChangeReaction> {
  const [desired, actual] = await Promise.all([
    getDesiredState(context, changes),
    getActualState(context),
  ])

  if (matchesDesiredState(desired, actual)) {
    return {
      type: 'none',
      requiresConfirmation: false,
      backup: { type: 'none' },
      apply: async () => {},
    }
  }

  return createReconcileReaction(context, desired.configSha256)
}
