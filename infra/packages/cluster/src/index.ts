import type { Component } from '@infra/core'

export interface Cluster {
  readonly name: string
  readonly components: readonly Component[]
  readonly publicServices: readonly string[]
}
