import type { Resource } from './resources'

export interface Component {
  readonly name: string
  readonly requires: readonly Resource[]
}
