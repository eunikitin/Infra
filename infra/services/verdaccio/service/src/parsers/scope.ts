import type { CollectedExtension, Extension } from '@infra/core'
import type { ScopeConfig } from '../declarations/scope'
import { UnsupportedExtensionError } from '@infra/core'
import { InvalidScopeConfigError } from '../errors/InvalidScopeConfig.error'

const scopeNamePattern = /^@?[a-z0-9-][a-z0-9._-]{0,210}$/u

export function isScope(extension: Extension): boolean {
  return extension.type === 'scope'
}

export function parseScope(collected: CollectedExtension): ScopeConfig {
  const { source, sourceCluster, extension } = collected
  if (!isScope(extension)) {
    throw new UnsupportedExtensionError(collected)
  }

  const { config } = extension
  if (
    typeof config !== 'object'
    || config === null
    || !('name' in config)
    || typeof config.name !== 'string'
    || !scopeNamePattern.test(config.name)
    || Object.keys(config).some(key => key !== 'name')
  ) {
    throw new InvalidScopeConfigError(`${source}.${sourceCluster}`)
  }

  return {
    name: config.name.replace(/^@/u, ''),
  }
}
