import type { Component } from './component'
import type { ConfigurationApi } from './configuration'

export interface Service extends Component {
  readonly kind: 'service'
  readonly public?: boolean
  readonly configuration?: ConfigurationApi
}
