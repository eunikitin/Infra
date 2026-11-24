import type { Command } from 'commander'
import { execFile } from 'node:child_process'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { promisify } from 'node:util'
import { reset as resetOpenBao } from '@infra/service-openbao'
import { reset as resetOpenTofuState } from '@infra/service-opentofu-state'
import { Option } from 'commander'

const executeFile = promisify(execFile)

export function registerResetCommand(program: Command): void {
  program
    .command('reset')
    .description('Delete the OpenTofu state database and OpenBao storage and keys')
    .addOption(new Option('--root <path>', 'Infra repository root (defaults to the current directory)').env('INFRA_ROOT'))
    .action(async ({ root }: { root?: string }) => {
      const rootDir = resolve(root ?? '.')
      const context = { rootDir }

      await executeFile('docker', [
        'compose',
        '-f',
        join(rootDir, 'infra/compose/compose.yaml'),
        '--profile',
        'opentofu-state',
        'stop',
        'openbao',
        'opentofu-state-postgres',
      ], { cwd: rootDir, windowsHide: true })

      await resetOpenBao(context)
      process.stdout.write('OpenBao storage and keys reset.\n')

      await resetOpenTofuState(context)
      process.stdout.write('OpenTofu state database reset.\n')
    })
}
