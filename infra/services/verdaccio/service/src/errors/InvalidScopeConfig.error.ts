export class InvalidScopeConfigError extends Error {
  constructor(source: string) {
    super(`Invalid Verdaccio scope from ${source}. Expected a lowercase npm scope name with an optional @ prefix and no additional fields.`)
    this.name = 'InvalidScopeConfigError'
  }
}
