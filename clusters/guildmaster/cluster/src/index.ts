import type { Cluster } from '@infra/cluster'
import { createGuildMaster } from '@guildmaster/project'

export const cluster: Cluster = {
  name: 'guildmaster',
  components: [
    createGuildMaster({
      verdaccio: 'verdaccio.foundation',
    }),
  ],
  publicServices: [],
}
