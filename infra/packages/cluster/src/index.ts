import type { Service } from '@infra/core'

export interface Cluster {
  readonly name: string
  readonly services: readonly Service[]
  readonly publicServices: readonly string[]
}
