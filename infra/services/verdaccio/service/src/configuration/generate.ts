import type { CollectedExtension, OperationContext } from '@infra/core'
import { readYamlDocument } from '@infra/yaml'
import { isMap } from 'yaml'
import { isScope, parseScope } from '../parsers'
import { BASE_CONFIG_YAML_PATH } from '../paths'

export interface GenerateOptions {
  readonly extensions: readonly CollectedExtension[]
}

export async function generate(
  context: OperationContext,
  { extensions }: GenerateOptions,
): Promise<ReadonlyMap<string, string>> {
  const scopes = new Set(extensions
    .filter(({ extension }) => extension.name === 'verdaccio' && isScope(extension))
    .map(extension => parseScope(extension).name)
    .filter(name => name !== 'infra'),
  )

  const configuration = await readYamlDocument(BASE_CONFIG_YAML_PATH, context.signal)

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
