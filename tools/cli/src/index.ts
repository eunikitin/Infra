#!/usr/bin/env node

import process from 'node:process'
import { log } from '@clack/prompts'
import { registerBootstrapCommand } from '@infra/operation-bootstrap'
import { registerResetCommand } from '@infra/operation-reset'
import { Command } from 'commander'
import packageJson from '../package.json' with { type: 'json' }
import { registerHealthCommand } from './commands/health'
import { registerOperationCommand } from './commands/operation'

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

registerBootstrapCommand(program)
registerResetCommand(program)
registerOperationCommand(program)
registerHealthCommand(program)

program.parseAsync().catch((error: unknown) => {
  const message = error instanceof Error
    ? error.message
    : String(error)
  program.error(`error: ${message}`)
})
