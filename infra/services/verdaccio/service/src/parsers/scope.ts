import type { CollectedResource, Resource } from '@infra/core'
import type { ScopeConfig } from '../declarations/scope'
import { UnsupportedResourceError } from '@infra/core'
import { InvalidScopeConfigError } from '../errors/InvalidScopeConfig.error'

const scopeNamePattern = /^@?[a-z0-9-][a-z0-9._-]{0,210}$/u

export function isScope(resource: Resource): boolean {
  return resource.type === 'scope'
}

export function parseScope(collected: CollectedResource): ScopeConfig {
  const { componentName, clusterName, resource } = collected
  if (!isScope(resource)) {
    throw new UnsupportedResourceError(collected)
  }

  const { config } = resource
  if (
    typeof config !== 'object'
    || config === null
    || !('name' in config)
    || typeof config.name !== 'string'
    || !scopeNamePattern.test(config.name)
    || Object.keys(config).some(key => key !== 'name')
  ) {
    throw new InvalidScopeConfigError(`${componentName}.${clusterName}`)
  }

  return {
    name: config.name.replace(/^@/u, ''),
  }
}
