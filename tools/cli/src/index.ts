#!/usr/bin/env node

import { stderr } from 'node:process'
import { log } from '@clack/prompts'
import { Command } from 'commander'
import packageJson from '../package.json' with { type: 'json' }

const program = new Command()
  .name('infra')
  .description('Manage infrastructure')
  .version(packageJson.version)
  .configureOutput({
    outputError(message, write) {
      if (stderr.isTTY) {
        log.error(message.trimEnd(), { output: stderr, spacing: 0 })
      }
      else {
        write(message)
      }
    },
  })
  .action(() => program.outputHelp())

program.parse()
