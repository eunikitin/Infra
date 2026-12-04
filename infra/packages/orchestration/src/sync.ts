import type { Component, OperationContext } from '@infra/core'
import { getOperationLockPath } from '@infra/core'
import { withLock } from '@infra/lock'
import { applyConfigurationPlan } from './applyConfigurationPlan'
import { generateConfigurationPlan } from './generateConfigurationPlan'

export async function sync(
  context: OperationContext,
  components: readonly Component[],
): Promise<void> {
  await withLock(
    getOperationLockPath(context.rootPath),
    async () => {
      const plan = await generateConfigurationPlan(context, components)
      await applyConfigurationPlan(context, plan)
    },
    context.signal,
  )
}
