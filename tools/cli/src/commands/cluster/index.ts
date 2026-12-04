import type { Command } from 'commander'
import process from 'node:process'
import { clusters } from '@infra/entry'

export function registerClusterCommands(program: Command): void {
  program
    .command('cluster')
    .description('Manage clusters')
    .command('list')
    .description('List registered clusters')
    .action(() => {
      for (const { cluster } of clusters) {
        process.stdout.write(`${cluster.name}\n`)
      }
    })
}
