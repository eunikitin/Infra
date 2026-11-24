import type { Command } from 'commander'
import { Buffer } from 'node:buffer'
import { resolve } from 'node:path'
import process from 'node:process'
import { isCancel, password } from '@clack/prompts'
import { getVaultSealStatus, initializeVault as openBaoInitializeVault, prepareRaftDataDir, unsealVault } from '@infra/service-openbao'
import { checkEncryption, checkConnection as openTofuCheckConnection, bootstrap as prepareOpenTofuState } from '@infra/service-opentofu-state'
import { Option } from 'commander'
import { startComposeService } from './services/startComposeService'

const bootstrapCancelled = new Error('Bootstrap cancelled.')

async function promptSecret(options: Parameters<typeof password>[0]): Promise<string> {
  const value = await password({ ...options, output: process.stderr })
  if (isCancel(value)) {
    throw bootstrapCancelled
  }
  return value
}

export function registerBootstrapCommand(program: Command): void {
  program
    .command('bootstrap')
    .description('Bootstrap the OpenTofu state database and OpenBao')
    .addOption(new Option('--root <path>', 'Infra repository root (defaults to the current directory)').env('INFRA_ROOT'))
    .action(async ({ root }: { root?: string }) => {
      if (!process.stdin.isTTY || !process.stderr.isTTY) {
        throw new Error('infra bootstrap requires an interactive terminal to read secrets.')
      }

      try {
        // OpenTofu
        const postgresPassword = await promptSecret({
          message: 'OpenTofu database password',
          validate: value => !value
            ? 'Enter the OpenTofu database password.'
            : undefined,
        })
        const stateEncryptionPassphrase = await promptSecret({
          message: 'OpenTofu state encryption passphrase',
          validate: value => Buffer.byteLength(value ?? '') < 16
            ? 'Enter a passphrase of at least 16 bytes.'
            : undefined,
        })

        const rootDir = resolve(root ?? '.')
        const context = { rootDir }

        if (!postgresPassword || /[\0\r\n]/.test(postgresPassword)) {
          throw new Error('Enter a nonempty, single-line PostgreSQL password.')
        }

        await prepareOpenTofuState(context)
        await startComposeService(context, 'opentofu-state-postgres', {
          OPENTOFU_POSTGRESQL_PASSWORD: postgresPassword,
        })
        if (!await openTofuCheckConnection(context, postgresPassword)) {
          throw new Error('Could not connect to PostgreSQL for OpenTofu state.')
        }

        // OpenBao
        await prepareRaftDataDir(rootDir)
        await startComposeService(context, 'openbao')
        const openBao = await openBaoInitializeVault(rootDir)
        const seal = await getVaultSealStatus(rootDir)

        if (!seal.initialized) {
          throw new Error('OpenBao initialization could not be confirmed.')
        }

        if (seal.sealed) {
          if (openBao === 'initialized') {
            process.stderr.write('OpenBao initialized. Keys saved to secrets/openbao/keys.txt under the Infra root.\n')
          }

          const count = seal.threshold - seal.progress
          const keys: string[] = []
          for (let number = 1; number <= count; number++) {
            const key = await promptSecret({
              message: `OpenBao unseal key ${number} of ${count}`,
              validate: (value) => {
                const share = value?.trim()
                if (!share || /\s/.test(share) || share.includes('\0')) {
                  return 'Enter one OpenBao unseal key.'
                }
                if (keys.includes(share)) {
                  return 'Enter a different OpenBao unseal key.'
                }
              },
            })
            keys.push(key.trim())
          }
          await unsealVault(rootDir, keys)
        }

        const stateEncryption = await checkEncryption(context, postgresPassword, stateEncryptionPassphrase)

        process.stdout.write('OpenTofu database is ready.\n')
        process.stdout.write(stateEncryption === 'verified'
          ? 'OpenTofu state encryption passphrase verified.\n'
          : 'OpenTofu state is empty. The encryption passphrase is still unverified.\n')
        process.stdout.write(openBao === 'initialized'
          ? 'OpenBao initialized and unsealed.\n'
          : 'Previously initialized OpenBao is unsealed.\n')
      }
      catch (error) {
        if (error !== bootstrapCancelled) {
          throw error
        }
        process.exitCode = 130
      }
    })
}
