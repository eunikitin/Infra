import type { Command } from 'commander'
import type { ServiceOperationOptions } from '../serviceOperation'
import { addServiceOperationOptions, runServiceOperation } from '../serviceOperation'

export function registerHealthCommand(program: Command): void {
  const command = program
    .command('health')
    .description('Run service health operations')

  addServiceOperationOptions(command)
    .action((options: ServiceOperationOptions) => runServiceOperation('health', options))
}
