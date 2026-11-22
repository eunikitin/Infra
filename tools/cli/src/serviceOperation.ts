import type { Command } from 'commander'
import { resolve } from 'node:path'
import process from 'node:process'
import { inspect } from 'node:util'
import { ServiceOperationStatus } from '@infra/core'
import { OperationRunner } from '@infra/operation-runner'
import { Option } from 'commander'

export interface ServiceOperationOptions {
  root?: string
  services?: string[]
}

export function addServiceOperationOptions(command: Command): Command {
  return command
    .option('-s, --services <service...>', 'Service names (defaults to all services)')
    .addOption(new Option('--root <path>', 'Infra repository root (defaults to the current directory)').env('INFRA_ROOT'))
}

export async function runServiceOperation(
  operationName: string,
  { root, services }: ServiceOperationOptions,
): Promise<void> {
  const runner = new OperationRunner({
    rootDir: resolve(root ?? '.'),
    servicesGlob: 'infra/services/*/automation',
  })

  for (const result of await runner.execute(operationName, services)) {
    const status = `${result.service}: ${result.status}`
    if (result.status === ServiceOperationStatus.Failed) {
      process.stderr.write(`${status}: ${result.error}\n`)
      process.exitCode = 1
    }
    else {
      const details = result.status === ServiceOperationStatus.Success && result.result !== undefined
        ? ` ${inspect(result.result)}`
        : ''
      process.stdout.write(`${status}${details}\n`)
    }
  }
}
