import type { Cluster } from '@infra/cluster'
import type { ExtensionSource } from '@infra/core'
import { join } from 'node:path'
import * as fatemystery from '@fatemystery/cluster'
import * as foundation from '@foundation/cluster'
import * as guildmaster from '@guildmaster/cluster'
import { ROOT_PATH } from '@infra/core'

const clustersPath = join(ROOT_PATH, 'clusters')

export const clusters: readonly {
  readonly cluster: Cluster
  readonly consumers: readonly ExtensionSource[]
  readonly rootPath: string
}[] = [
  {
    cluster: foundation.cluster,
    consumers: foundation.consumers,
    rootPath: join(clustersPath, 'foundation'),
  },
  {
    cluster: guildmaster.cluster,
    consumers: guildmaster.consumers,
    rootPath: join(clustersPath, 'guildmaster'),
  },
  {
    cluster: fatemystery.cluster,
    consumers: fatemystery.consumers,
    rootPath: join(clustersPath, 'fatemystery'),
  },
]
