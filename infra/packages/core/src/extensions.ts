export interface Extension<TConfig = unknown> {
  readonly name: string
  readonly type: string
  readonly config: TConfig
}

export interface ExtensionSource {
  readonly name: string
  readonly extensions: readonly Extension[]
}

export interface CollectedExtension {
  readonly source: string
  readonly extension: Extension
}
