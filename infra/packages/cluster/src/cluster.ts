import type { Component, Service } from '@infra/core'

export interface Cluster {
  readonly name: string
  readonly components: readonly Component[]
}

export interface ClusterCompositionEntry {
  readonly cluster: Cluster
  readonly clusterRootPath: string
}

export function makePublic<TService extends Service>(
  service: TService,
): Omit<TService, 'public'> & { readonly public: true } {
  return {
    ...service,
    public: true,
  }
}
