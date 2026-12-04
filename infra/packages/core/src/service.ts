import type { Component } from './component'

export interface Service extends Component {
  readonly kind: 'service'
}
