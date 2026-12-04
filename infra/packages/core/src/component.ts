import type { Extension } from './extensions'

export interface Component {
  readonly name: string
  readonly requires: readonly Extension[]
}
