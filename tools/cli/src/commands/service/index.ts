import type { Command } from 'commander'
import { listServices } from './list'
import { planService } from './plan'
import { syncService } from './sync'

export function registerServiceCommands(program: Command): void {
  const service = program.command('service').description('Manage service instances')

  service
    .command('list')
    .description('List registered service instances by full address')
    .option('--cluster <name>', 'Show services in the specified cluster')
    .action(listServices)

  service
    .command('plan <address>')
    .description('Prepare and show a configuration plan')
    .action(planService)

  service
    .command('sync <address>')
    .description('Synchronize a service instance and verify the result')
    .action(syncService)
}
