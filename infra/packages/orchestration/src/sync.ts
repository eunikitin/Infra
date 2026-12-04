import type { ClusterCompositionEntry } from '@infra/cluster'
import type { ConfirmConfigurationPlan } from './applyConfigurationPlan'
import type { ConfigurationPlan } from './generateConfigurationPlan'
import type { OrchestrationContext } from './resolveConfigurationTarget'
import { getOperationLockPath } from '@infra/core'
import { withLock } from '@infra/lock'
import { applyConfigurationPlan } from './applyConfigurationPlan'
import { prepareConfigurationPlan } from './generateConfigurationPlan'
import { resolveConfigurationTarget } from './resolveConfigurationTarget'

interface SyncOptions {
  readonly onPlan?: (plan: ConfigurationPlan) => void
  readonly confirm?: ConfirmConfigurationPlan
}

export async function sync(
  context: OrchestrationContext,
  composition: readonly ClusterCompositionEntry[],
  serviceAddress: string,
  { onPlan, confirm }: SyncOptions = {},
): Promise<void> {
  const target = resolveConfigurationTarget(context, composition, serviceAddress)
  if (!target) {
    context.logger.info(`No configuration to synchronize for ${serviceAddress}.`)
    return
  }

  await withLock(
    getOperationLockPath(target.context.clusterRootPath),
    async () => {
      const plan = await prepareConfigurationPlan(target)
      onPlan?.(plan)
      await applyConfigurationPlan(target.context, plan, confirm)
    },
    context.signal,
  )
}
