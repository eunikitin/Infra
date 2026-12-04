import type { Cluster } from '@infra/cluster'
import { join } from 'node:path'
import { cluster as fateMysteryCluster } from '@fatemystery/cluster'
import { cluster as foundationCluster } from '@foundation/cluster'
import { cluster as guildMasterCluster } from '@guildmaster/cluster'
import { ROOT_PATH } from '@infra/core'

const clustersPath = join(ROOT_PATH, 'clusters')

export const clusters: readonly {
  readonly cluster: Cluster
  readonly rootPath: string
}[] = [
  {
    cluster: foundationCluster,
    rootPath: join(clustersPath, 'foundation'),
  },
  {
    cluster: guildMasterCluster,
    rootPath: join(clustersPath, 'guildmaster'),
  },
  {
    cluster: fateMysteryCluster,
    rootPath: join(clustersPath, 'fatemystery'),
  },
]
