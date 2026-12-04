import type { Project } from '@infra/project'
import { createGuildMaster } from '@guildmaster/project'

export const consumers: readonly Project[] = [
  createGuildMaster({
    verdaccio: 'verdaccio.foundation',
  }),
]
