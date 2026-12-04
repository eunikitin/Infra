import type { Component, ConfigurationChanges, OperationContext } from '@infra/core'
import { collectExtensions, compareConfiguration, resolveServicePaths } from '@infra/core'
import * as verdaccio from '@infra/service-verdaccio'

export interface ConfigurationPlan {
  readonly rootPath: string
  readonly service: 'verdaccio'
  readonly files: ReadonlyMap<string, string>
  readonly changes: ConfigurationChanges
  readonly reaction: verdaccio.VerdaccioConfigurationChangeReaction
}

export async function generateConfigurationPlan(
  context: OperationContext,
  components: readonly Component[],
): Promise<ConfigurationPlan> {
  const service = 'verdaccio'
  const extensions = collectExtensions(components).get(service) ?? []
  const files = await verdaccio.generate(context, { extensions })
  const { getEnvironmentPath } = resolveServicePaths(service)
  const changes = await compareConfiguration(getEnvironmentPath(context.rootPath), files, context.signal)
  const reaction = await verdaccio.getConfigurationChangeReaction(context, { changes })

  return {
    rootPath: context.rootPath,
    service,
    files,
    changes,
    reaction,
  }
}
