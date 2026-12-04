import type { Component, Service } from '@infra/core'

export interface Cluster {
  readonly name: string
  readonly components: readonly Component[]
}

export function makePublic<TService extends Service>(
  service: TService,
): Omit<TService, 'public'> & { readonly public: true } {
  return {
    ...service,
    public: true,
  }
}
