import type { ExtensionSource, OperationContext } from '@infra/core'
import { getOperationLockPath } from '@infra/core'
import { withLock } from '@infra/lock'
import { applyConfigurationPlan } from './applyConfigurationPlan'
import { generateConfigurationPlan } from './generateConfigurationPlan'

export async function sync(
  context: OperationContext,
  consumers: readonly ExtensionSource[],
): Promise<void> {
  await withLock(
    getOperationLockPath(context.rootPath),
    async () => {
      const plan = await generateConfigurationPlan(context, consumers)
      await applyConfigurationPlan(context, plan)
    },
    context.signal,
  )
}
