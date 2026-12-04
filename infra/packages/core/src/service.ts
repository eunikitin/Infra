import type { Component } from './component'
import type { ConfigurationApi } from './configuration'

export interface Service extends Component {
  readonly kind: 'service'
  readonly configuration?: ConfigurationApi
}
