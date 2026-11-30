import type { CollectedExtension, OperationContext } from '@infra/core'
import { readFile } from 'node:fs/promises'
import { isMap, parseDocument } from 'yaml'

export interface GenerateOptions {
  readonly extensions: readonly CollectedExtension[]
}

const scopeNamePattern = /^[a-z0-9-][a-z0-9._-]{0,210}$/u

function getScopeName({ source, extension }: CollectedExtension): string {
  if (extension.name !== 'verdaccio' || extension.type !== 'scope') {
    throw new Error(`Unsupported Verdaccio extension from ${source}: ${extension.name}/${extension.type}.`)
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
    throw new Error(`Invalid Verdaccio scope from ${source}. Expected a lowercase npm scope name without @ and no additional fields.`)
  }

  return config.name
}

export async function generate(
  context: OperationContext,
  { extensions }: GenerateOptions,
): Promise<ReadonlyMap<string, string>> {
  const scopes = new Set(extensions.map(getScopeName))
  scopes.delete('infra')

  const basePath = new URL('configuration/config.yaml', import.meta.resolve('@infra/service-verdaccio/package.json'))
  const base = await readFile(basePath, { encoding: 'utf8', signal: context.signal })
  const configuration = parseDocument(base)
  if (configuration.errors.length > 0) {
    throw new Error('Invalid Verdaccio base configuration.', { cause: configuration.errors[0] })
  }

  const privateRule = configuration.getIn(['packages', '@infra/*'])
  if (!isMap(privateRule)) {
    throw new Error('Verdaccio base configuration must define the package rule @infra/*.')
  }

  for (const name of [...scopes].sort()) {
    configuration.setIn(['packages', `@${name}/*`], configuration.createAlias(privateRule, 'private'))
  }

  const contents = configuration.toString()
  return new Map([
    ['config.yaml', contents],
  ])
}
