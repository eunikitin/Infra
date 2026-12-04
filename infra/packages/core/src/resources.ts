export interface Resource<TConfig = unknown> {
  readonly serviceAddress: string
  readonly type: string
  readonly config: TConfig
}

export interface CollectedResource {
  readonly componentName: string
  readonly clusterName: string
  readonly resource: Resource
}
