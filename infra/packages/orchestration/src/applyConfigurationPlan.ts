import type { OperationContext } from '@infra/core'
import type { ConfigurationPlan } from './generateConfigurationPlan'
import { compareConfiguration, publishConfiguration, resolveServicePaths } from '@infra/core'
import * as verdaccio from '@infra/service-verdaccio'

export async function applyConfigurationPlan(
  context: OperationContext,
  plan: ConfigurationPlan,
): Promise<void> {
  context.signal?.throwIfAborted()

  if (plan.rootPath !== context.rootPath) {
    throw new Error('Configuration plan belongs to a different infrastructure root.')
  }
  if (plan.reaction.requiresConfirmation) {
    throw new Error('Configuration plan requires confirmation.')
  }
  if (plan.reaction.backup.type !== 'none') {
    throw new Error('Configuration plan requires a backup.')
  }

  const { getEnvironmentPath } = resolveServicePaths(plan.service)
  const directory = getEnvironmentPath(context.rootPath)

  context.logger.info(`Publishing configuration for ${plan.service}.`)
  await publishConfiguration(directory, plan.changes, context.signal)
  context.logger.info(`Published configuration for ${plan.service}.`)

  context.signal?.throwIfAborted()
  context.logger.info(`Applying reaction ${plan.reaction.type} for ${plan.service}.`)
  await plan.reaction.apply()
  context.logger.info(`Applied reaction for ${plan.service}.`)

  context.signal?.throwIfAborted()
  const changes = await compareConfiguration(directory, plan.files, context.signal)
  if ([
    ...changes.values(),
  ].some(change => change.type !== 'unchanged')) {
    throw new Error(`Published configuration does not match the plan for ${plan.service}.`)
  }

  const reaction = await verdaccio.getConfigurationChangeReaction(context, { changes })
  if (reaction.type !== 'none') {
    throw new Error(`Service ${plan.service} did not reach the desired state.`)
  }

  context.logger.info(`Verified configuration and state for ${plan.service}.`)
}
