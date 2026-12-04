import type { Project } from '@infra/project'
import { createFateMystery } from '@fatemystery/project'

export const consumers: readonly Project[] = [
  createFateMystery({
    verdaccio: 'verdaccio.foundation',
  }),
]
