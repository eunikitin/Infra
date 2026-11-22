import type { Command } from 'commander'
import type { ServiceOperationOptions } from '../serviceOperation'
import { addServiceOperationOptions, runServiceOperation } from '../serviceOperation'

export function registerOperationCommand(program: Command): void {
  const command = program
    .command('operation')
    .alias('o')
    .description('Run an operation on infrastructure services')
    .usage('<operationName> [options]')
    .argument('<operationName>', 'Name of the operation')

  addServiceOperationOptions(command)
    .action((operationName: string, options: ServiceOperationOptions) => runServiceOperation(operationName, options))
}
