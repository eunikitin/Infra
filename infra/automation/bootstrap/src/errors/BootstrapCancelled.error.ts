export class BootstrapCancelledError extends Error {
  constructor() {
    super('Bootstrap cancelled.')
    this.name = 'BootstrapCancelledError'
  }
}
