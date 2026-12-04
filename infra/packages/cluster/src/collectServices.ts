import type { Component, Service } from '@infra/core'
import type { Cluster } from './cluster'
import { isAddressPart } from './isAddressPart'

export interface ServiceInstance {
  readonly address: string
  readonly cluster: string
  readonly service: Service
}

function isService(component: Component): component is Service {
  return 'kind' in component && component.kind === 'service'
}

function registerName(name: string, names: Set<string>, namespace: string): void {
  if (!isAddressPart(name)) {
    throw new Error(`Invalid name "${String(name)}" in ${namespace}.`)
  }
  if (names.has(name)) {
    throw new Error(`Duplicate name "${name}" in ${namespace}.`)
  }
  names.add(name)
}

export function collectServices(clusters: readonly Cluster[]): Map<string, ServiceInstance> {
  const services = new Map<string, ServiceInstance>()
  const clusterNames = new Set<string>()

  for (const { name: cluster, components } of clusters) {
    registerName(cluster, clusterNames, 'the cluster composition')

    if (!Array.isArray(components)) {
      throw new TypeError(`Invalid components for cluster "${cluster}".`)
    }
    const componentNames = new Set<string>()
    for (const component of components) {
      registerName(component.name, componentNames, `cluster "${cluster}"`)

      if (isService(component)) {
        const address = `${component.name}.${cluster}`
        services.set(address, { address, cluster, service: component })
      }
    }
  }

  return services
}
