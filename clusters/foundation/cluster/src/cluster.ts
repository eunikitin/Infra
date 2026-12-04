import type { Cluster } from '@infra/cluster'
import { createVerdaccio } from '@infra/service-verdaccio'

const verdaccio = createVerdaccio({
  name: 'verdaccio',
})

export const cluster: Cluster = {
  name: 'foundation',
  services: [
    verdaccio,
  ],
  publicServices: [
    verdaccio.name,
  ],
}
