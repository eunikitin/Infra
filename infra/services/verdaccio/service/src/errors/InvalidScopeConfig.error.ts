export class InvalidScopeConfigError extends Error {
  constructor(componentAddress: string) {
    super(`Invalid Verdaccio scope from component "${componentAddress}". Expected a lowercase npm scope name with an optional @ prefix and no additional fields.`)
    this.name = 'InvalidScopeConfigError'
  }
}
