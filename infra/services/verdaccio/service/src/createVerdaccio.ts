import type { Service } from '@infra/core'

export interface VerdaccioOptions {
  readonly name: string
}

export function createVerdaccio({ name }: VerdaccioOptions): Service {
  return {
    kind: 'service',
    name,
    requires: [],
  }
}
