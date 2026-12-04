import process from 'node:process'
import { collectServices } from '@infra/cluster'
import { clusters } from '@infra/entry'

export function listServices({ cluster: clusterName }: { cluster?: string }): void {
  const registeredClusters = clusters.map(({ cluster }) => cluster)
  if (clusterName !== undefined && !registeredClusters.some(cluster => cluster.name === clusterName)) {
    throw new Error(`Unknown cluster "${clusterName}".`)
  }

  for (const instance of collectServices(registeredClusters).values()) {
    if (clusterName === undefined || instance.clusterName === clusterName) {
      process.stdout.write(`${instance.address}\n`)
    }
  }
}
