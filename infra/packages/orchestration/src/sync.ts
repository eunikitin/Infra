import type { ClusterCompositionEntry } from '@infra/cluster'
import type { OrchestrationContext } from './resolveConfigurationTarget'
import { getOperationLockPath } from '@infra/core'
import { withLock } from '@infra/lock'
import { applyConfigurationPlan } from './applyConfigurationPlan'
import { prepareConfigurationPlan } from './generateConfigurationPlan'
import { resolveConfigurationTarget } from './resolveConfigurationTarget'

export async function sync(
  context: OrchestrationContext,
  composition: readonly ClusterCompositionEntry[],
  serviceAddress: string,
): Promise<void> {
  const target = resolveConfigurationTarget(context, composition, serviceAddress)
  if (!target) {
    return
  }

  await withLock(
    getOperationLockPath(target.context.clusterRootPath),
    async () => {
      const plan = await prepareConfigurationPlan(target)
      await applyConfigurationPlan(target.context, plan)
    },
    context.signal,
  )
}
