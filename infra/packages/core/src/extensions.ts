export interface ServiceExtension<TConfig = unknown> {
  readonly service: string
  readonly type: string
  readonly config: TConfig
}

export interface ExtensionSource {
  readonly name: string
  readonly extensions: readonly ServiceExtension[]
}

export interface CollectedExtension {
  readonly source: string
  readonly extension: ServiceExtension
}
