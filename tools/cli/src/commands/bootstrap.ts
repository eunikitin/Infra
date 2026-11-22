import type { Command } from 'commander'
import { Buffer } from 'node:buffer'
import { resolve } from 'node:path'
import process from 'node:process'
import { isCancel, password } from '@clack/prompts'
import { bootstrap } from '@infra/operation-bootstrap'
import { Option } from 'commander'

export function registerBootstrapCommand(program: Command): void {
  program
    .command('bootstrap')
    .description('Start PostgreSQL for OpenTofu state')
    .addOption(new Option('--root <path>', 'Infra repository root (defaults to the current directory)').env('INFRA_ROOT'))
    .action(async ({ root }: { root?: string }) => {
      if (!process.stdin.isTTY || !process.stderr.isTTY) {
        throw new Error('infra bootstrap requires an interactive terminal to read secrets.')
      }

      if (isCancel(await password({
        message: 'OpenTofu state encryption passphrase',
        output: process.stderr,
        validate: value => Buffer.byteLength(value ?? '') < 16
          ? 'Enter a passphrase of at least 16 bytes.'
          : undefined,
      }))) {
        process.exitCode = 130
        return
      }

      const postgresPassword = await password({
        message: 'PostgreSQL password',
        output: process.stderr,
        validate: value => !value
          ? 'Enter the PostgreSQL password.'
          : undefined,
      })
      if (isCancel(postgresPassword)) {
        process.exitCode = 130
        return
      }

      const rootDir = resolve(root ?? '.')
      await bootstrap({ rootDir }, postgresPassword)
      process.stdout.write('PostgreSQL for OpenTofu state is ready.\n')
    })
}
