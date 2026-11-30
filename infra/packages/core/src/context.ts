/** Absolute paths used by infrastructure operations. */
export interface InfraPaths {
  readonly root: string
  readonly environment: string
  readonly data: string
  readonly logs: string
  readonly secrets: string
}

/** Records operation messages that are safe to expose. */
export interface Logger {
  info: (message: string) => void
  warn: (message: string) => void
  error: (message: string) => void
}

export interface OperationContext {
  readonly paths: InfraPaths
  readonly logger: Logger
  readonly signal?: AbortSignal
}
