import type { ClusterCompositionEntry } from '@infra/cluster'
import { join } from 'node:path'
import { cluster as fateMysteryCluster } from '@fatemystery/cluster'
import { cluster as foundationCluster } from '@foundation/cluster'
import { cluster as guildMasterCluster } from '@guildmaster/cluster'
import { ROOT_PATH } from '@infra/core'

const clustersPath = join(ROOT_PATH, 'clusters')

export const clusters: readonly ClusterCompositionEntry[] = [
  {
    cluster: foundationCluster,
    clusterRootPath: join(clustersPath, 'foundation'),
  },
  {
    cluster: guildMasterCluster,
    clusterRootPath: join(clustersPath, 'guildmaster'),
  },
  {
    cluster: fateMysteryCluster,
    clusterRootPath: join(clustersPath, 'fatemystery'),
  },
]
