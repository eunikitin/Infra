import type { OperationContext } from '@infra/core'
import type { ConfigurationPlan } from './generateConfigurationPlan'
import { compareConfiguration, publishConfiguration, resolveServicePaths } from '@infra/core'

export type ConfirmConfigurationPlan = (plan: ConfigurationPlan) => boolean | Promise<boolean>

export async function applyConfigurationPlan(
  context: OperationContext,
  plan: ConfigurationPlan,
  confirm?: ConfirmConfigurationPlan,
): Promise<void> {
  context.signal?.throwIfAborted()

  if (
    plan.context.clusterRootPath !== context.clusterRootPath
    || plan.context.infrastructureRootPath !== context.infrastructureRootPath
    || plan.context.serviceName !== context.serviceName
  ) {
    throw new Error(`Configuration plan for "${plan.address}" belongs to a different service placement.`)
  }
  if (plan.reaction.backup.type !== 'none') {
    throw new Error('Configuration plan requires a backup.')
  }
  if (plan.reaction.requiresConfirmation && (await confirm?.(plan)) !== true) {
    throw new Error('Configuration plan requires confirmation.')
  }

  context.signal?.throwIfAborted()
  const { getEnvironmentPath } = resolveServicePaths(context.serviceName)
  const directory = getEnvironmentPath(context.clusterRootPath)

  context.logger.info(`Publishing configuration for ${plan.address}.`)
  await publishConfiguration(directory, plan.changes, context.signal)
  context.logger.info(`Published configuration for ${plan.address}.`)

  context.signal?.throwIfAborted()
  context.logger.info(`Applying reaction ${plan.reaction.type} for ${plan.address}.`)
  await plan.reaction.apply()
  context.logger.info(`Applied reaction for ${plan.address}.`)

  context.signal?.throwIfAborted()
  const changes = await compareConfiguration(directory, plan.files, context.signal)
  if ([
    ...changes.values(),
  ].some(change => change.type !== 'unchanged')) {
    throw new Error(`Published configuration does not match the plan for ${plan.address}.`)
  }

  const reaction = await plan.configuration.getConfigurationChangeReaction(context, { changes })
  if (reaction.type !== 'none') {
    throw new Error(`Service ${plan.address} did not reach the desired state.`)
  }

  context.logger.info(`Verified configuration and state for ${plan.address}.`)
}
