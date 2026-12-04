import type { Project } from '@infra/project'
import { scope } from '@infra/service-verdaccio/declarations'

export interface GuildMasterOptions {
  readonly verdaccio: string
}

export function createGuildMaster(options: GuildMasterOptions): Project {
  return {
    name: 'guildmaster',
    requires: [
      scope(
        { name: '@guildmaster' },
        options.verdaccio,
      ),
    ],
  }
}
