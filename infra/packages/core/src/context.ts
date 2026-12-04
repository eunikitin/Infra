/** Records operation messages that are safe to expose. */
export interface Logger {
  info: (message: string) => void
  warn: (message: string) => void
  error: (message: string) => void
}

export interface OperationContext {
  /** Working root of the cluster hosting the service. */
  readonly clusterRootPath: string
  /** Root containing the shared infra/ definitions. */
  readonly infrastructureRootPath: string
  readonly serviceName: string
  readonly logger: Logger
  readonly signal?: AbortSignal
}
