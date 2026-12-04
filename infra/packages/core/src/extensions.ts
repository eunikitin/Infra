export interface Extension<TConfig = unknown> {
  readonly name: string
  readonly type: string
  readonly config: TConfig
}

export interface CollectedExtension {
  readonly source: string
  readonly sourceCluster: string
  readonly extension: Extension
}
