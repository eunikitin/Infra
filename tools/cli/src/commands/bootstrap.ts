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
    .description('Bootstrap the OpenTofu state database and OpenBao')
    .addOption(new Option('--root <path>', 'Infra repository root (defaults to the current directory)').env('INFRA_ROOT'))
    .action(async ({ root }: { root?: string }) => {
      if (!process.stdin.isTTY || !process.stderr.isTTY) {
        throw new Error('infra bootstrap requires an interactive terminal to read secrets.')
      }

      const postgresPassword = await password({
        message: 'OpenTofu database password',
        output: process.stderr,
        validate: value => !value
          ? 'Enter the OpenTofu database password.'
          : undefined,
      })
      if (isCancel(postgresPassword)) {
        process.exitCode = 130
        return
      }

      const stateEncryptionPassphrase = await password({
        message: 'OpenTofu state encryption passphrase',
        output: process.stderr,
        validate: value => Buffer.byteLength(value ?? '') < 16
          ? 'Enter a passphrase of at least 16 bytes.'
          : undefined,
      })
      if (isCancel(stateEncryptionPassphrase)) {
        process.exitCode = 130
        return
      }

      const rootDir = resolve(root ?? '.')
      const { openBao, stateEncryption } = await bootstrap({ rootDir }, postgresPassword, stateEncryptionPassphrase)
      process.stdout.write('OpenTofu database is ready.\n')
      process.stdout.write(stateEncryption === 'verified'
        ? 'OpenTofu state encryption passphrase verified.\n'
        : 'OpenTofu state is empty. The encryption passphrase is still unverified.\n')
      process.stdout.write(openBao === 'initialized'
        ? 'OpenBao initialized and sealed. Keys saved to secrets/openbao/keys.txt.\n'
        : 'OpenBao is already initialized.\n')
    })
}
