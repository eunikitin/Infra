/** Records operation messages that are safe to expose. */
export interface Logger {
  info: (message: string) => void
  warn: (message: string) => void
  error: (message: string) => void
}

export interface OperationContext {
  readonly rootPath: string
  readonly logger: Logger
  readonly signal?: AbortSignal
}
