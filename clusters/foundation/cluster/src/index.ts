import type { Cluster } from '@infra/cluster'
import { makePublic } from '@infra/cluster'
import { createVerdaccio } from '@infra/service-verdaccio'

export const cluster: Cluster = {
  name: 'foundation',
  components: [
    makePublic(createVerdaccio({ name: 'verdaccio' })),
  ],
}
