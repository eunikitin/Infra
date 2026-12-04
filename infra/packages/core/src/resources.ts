export interface Resource<TConfig = unknown> {
  readonly name: string
  readonly type: string
  readonly config: TConfig
}

export interface CollectedResource {
  readonly source: string
  readonly sourceCluster: string
  readonly resource: Resource
}
