import type { Project } from '@infra/project'
import { scope } from '@infra/service-verdaccio/declarations'

export interface FateMysteryOptions {
  readonly verdaccio: string
}

export function createFateMystery(options: FateMysteryOptions): Project {
  return {
    name: 'fatemystery',
    extensions: [
      scope(
        { name: '@fatemystery' },
        options.verdaccio,
      ),
    ],
  }
}
