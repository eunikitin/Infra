import type { GenerateConfigurationOptions, OperationContext } from '@infra/core'
import { readYamlDocument } from '@infra/yaml'
import { isMap } from 'yaml'
import { parseScope } from '../parsers'
import { BASE_CONFIG_YAML_PATH } from '../paths'

export async function generate(
  context: OperationContext,
  { extensions }: GenerateConfigurationOptions,
): Promise<ReadonlyMap<string, string>> {
  const scopes = new Set(extensions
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
