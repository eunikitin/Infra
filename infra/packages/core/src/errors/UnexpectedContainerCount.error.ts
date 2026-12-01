export class UnexpectedContainerCountError extends Error {
  constructor(serviceName: string, expected: number, actual: number) {
    super(`Unexpected container count for ${serviceName}: expected ${expected}, found ${actual}.`)
    this.name = 'UnexpectedContainerCountError'
  }
}
