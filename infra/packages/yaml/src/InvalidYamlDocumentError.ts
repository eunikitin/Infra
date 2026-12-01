import type { YAMLParseError } from 'yaml'

export class InvalidYamlDocumentError extends Error {
  readonly path: string
  readonly errors: readonly YAMLParseError[]

  constructor(path: string, errors: readonly YAMLParseError[]) {
    super(`Invalid YAML document at ${path}.\n${errors.map(({ message }) => message).join('\n')}`)
    this.name = 'InvalidYamlDocumentError'
    this.path = path
    this.errors = errors
  }
}
