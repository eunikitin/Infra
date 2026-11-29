#!/usr/bin/env node

import process from 'node:process'
import { Argument, Command } from 'commander'
import packageJson from '../package.json' with { type: 'json' }
import { describeError } from './ClientError'
import { resourceNames, sync } from './sync'

const program = new Command()
  .name('infra-client')
  .description('Synchronize this Windows workstation with Infra')
  .version(packageJson.version)
  .addHelpText('after', '\nBootstrap sets the manifest URL in %LOCALAPPDATA%\\Infra\\client\\connection.json.\n'
    + 'Set INFRA_OPENBAO_TOKEN to a client-scoped token for resources that require secrets.\n'
    + 'Optional connection.json paseoWorkspaces maps LiteLLM consumers to absolute checkout paths.')

program.command('pull')
  .description('Apply configuration and verify the result')
  .addArgument(new Argument('[resource]', 'resource to synchronize with its dependencies').choices(resourceNames))
  .action(async (resource) => {
    await sync(true, resource)
  })

program.command('status')
  .description('Report which resources require changes')
  .action(async () => {
    await sync(false)
  })

program.parseAsync().catch((error: unknown) => {
  console.error(describeError(error))
  process.exitCode = 1
})
