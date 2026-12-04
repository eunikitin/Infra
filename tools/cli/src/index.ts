#!/usr/bin/env node

import process from 'node:process'
import { log } from '@clack/prompts'
import { Command } from 'commander'
import packageJson from '../package.json' with { type: 'json' }
import { registerClusterCommands } from './commands/cluster'
import { registerServiceCommands } from './commands/service'

const program = new Command()
  .name('infra')
  .description('Manage infrastructure')
  .version(packageJson.version)
  .configureOutput({
    outputError(message, write) {
      if (process.stderr.isTTY) {
        log.error(message.trimEnd(), { output: process.stderr, spacing: 0 })
      }
      else {
        write(message)
      }
    },
  })
  .action(() => program.outputHelp())

registerClusterCommands(program)
registerServiceCommands(program)

program.parseAsync().catch((error: unknown) => {
  program.error(getErrorMessage(error))
})

function getErrorMessage(error: unknown): string {
  if (!(error instanceof Error)) {
    return 'Infrastructure command failed.'
  }
  // External command output and YAML diagnostics can contain configuration values.
  if ('stderr' in error) {
    return 'An external command failed.'
  }
  if ('path' in error && 'errors' in error) {
    return 'Could not parse a service configuration file.'
  }
  return error.message
}
