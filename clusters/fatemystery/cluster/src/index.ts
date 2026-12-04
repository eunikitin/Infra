import type { Cluster } from '@infra/cluster'
import { createFateMystery } from '@fatemystery/project'

export const cluster: Cluster = {
  name: 'fatemystery',
  components: [
    createFateMystery({
      verdaccio: 'verdaccio.foundation',
    }),
  ],
  publicServices: [],
}
