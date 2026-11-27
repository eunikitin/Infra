import type { Command } from 'commander'
import { Buffer } from 'node:buffer'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { parseEnv } from 'node:util'
import { assertOpenBaoNamespaceAbsent, openBaoBaseStack, rootCaPemPath } from '@infra/env-openbao'
import { checkStackEncryption, initializeStack } from '@infra/opentofu'
import { authentikCredentialsLocation, initializeEmbeddedOutpostHost } from '@infra/service-authentik'
import { bootstrap as prepareDagu } from '@infra/service-dagu'
import { bootstrap as prepareNginx } from '@infra/service-nginx'
import { checkConnection as openTofuCheckConnection, bootstrap as prepareOpenTofuState } from '@infra/service-opentofu-state'
import { Argument, Option } from 'commander'

import authentikDaguStack from '../../../environment/authentik/stacks/dagu/stack.json' with { type: 'json' }
import { AUTHENTIK_URL, OPEN_BAO_URL } from './configs/urls.config'
import { configureOpenBaoPki } from './configureOpenBaoPki'
import { BootstrapCancelledError } from './errors/BootstrapCancelled.error'
import { applyApprovedStackPlan } from './helpers/applyApprovedStackPlan'
import { getOpenTofuApiToken } from './helpers/getOpenTofuApiToken'
import { promptSecret } from './helpers/promptSecret'
import { startComposeService } from './helpers/startComposeService'
import { startAuthentik } from './startAuthentik'
import { startLangfuse } from './startLangfuse'
import { configureLiteLlmGateway, startLiteLlm } from './startLiteLlm'
import { startOpenBao } from './startOpenBao'
import { startVerdaccio } from './startVerdaccio'
import { verifyDaguGateway } from './verifyDaguGateway'

type BootstrapStack = 'pki' | 'litellm' | 'langfuse' | 'verdaccio'

function validateBootstrapOptions(stack: BootstrapStack | undefined, reauthorize?: string): void {
  if (reauthorize !== undefined && stack !== 'litellm') {
    throw new Error('--reauthorize requires infra bootstrap litellm.')
  }
  if (stack !== 'langfuse' && stack !== 'verdaccio' && (!process.stdin.isTTY || !process.stderr.isTTY)) {
    throw new Error('infra bootstrap requires an interactive terminal to read secrets.')
  }
}

export function registerBootstrapCommand(program: Command): void {
  program
    .command('bootstrap')
    .description('Bootstrap OpenTofu state, OpenBao, Nginx, Authentik, Dagu, LiteLLM, Langfuse and Verdaccio')
    .addArgument(new Argument('[stack]', 'Configure PKI, LiteLLM, Langfuse, or Verdaccio').choices([
      'pki',
      'litellm',
      'langfuse',
      'verdaccio',
    ]))
    .addOption(new Option('--root <path>', 'Infra repository root (defaults to the current directory)').env('INFRA_ROOT'))
    .addOption(new Option('--reauthorize <account>', 'Sign in again to one ChatGPT account with bootstrap litellm'))
    .action(async (stack: BootstrapStack | undefined, { root, reauthorize }: { root?: string, reauthorize?: string }) => {
      validateBootstrapOptions(stack, reauthorize)

      try {
        const rootDir = resolve(root ?? '.')
        const envFile = await readFile(resolve(rootDir, '.env'), 'utf8').catch((error: NodeJS.ErrnoException) => {
          if (error.code === 'ENOENT') {
            return ''
          }
          throw error
        })
        const fileEnvironment = parseEnv(envFile)
        const getEnvironmentVariable = (name: string): string | undefined => process.env[name] ?? fileEnvironment[name]
        const environmentVaultToken = getEnvironmentVariable('OPENBAO_ROOT_TOKEN')?.trim() || getEnvironmentVariable('VAULT_TOKEN')
        const environmentRootCaPassphrase = getEnvironmentVariable('ROOT_CA_PASSPHRASE')
        const context = { rootDir }

        if (stack === 'verdaccio') {
          const vaultToken = await promptSecret({
            message: 'OpenBao API token',
            validate: value => /^\S+$/.test(value?.trim() ?? '')
              ? undefined
              : 'Enter a valid OpenBao API token.',
          }, environmentVaultToken?.trim())
          await startVerdaccio(context, vaultToken.trim())
          return
        }

        // OpenTofu
        const postgresPassword = await promptSecret({
          message: 'OpenTofu database password',
          validate: value => !value || /[\0\r\n]/.test(value)
            ? 'Enter a nonempty, single-line PostgreSQL password.'
            : undefined,
        }, getEnvironmentVariable('OPEN_TOFU_POSTGRES_PASSWORD'))
        const stateEncryptionPassphrase = await promptSecret({
          message: 'OpenTofu state encryption passphrase',
          validate: value => Buffer.byteLength(value ?? '') < 16
            ? 'Enter a passphrase of at least 16 bytes.'
            : undefined,
        }, getEnvironmentVariable('OPEN_TOFU_ENCRYPTION_PASSPHRASE'))

        const stackState = { rootDir, postgresPassword, stateEncryptionPassphrase }
        if (stack === 'langfuse') {
          const vaultToken = await getOpenTofuApiToken(environmentVaultToken, 'OpenBao')
          await startLangfuse(stackState, vaultToken, {
            authentikToken: getEnvironmentVariable('AUTHENTIK_TOKEN'),
          })
          return
        }
        if (stack === 'pki') {
          const vaultToken = await getOpenTofuApiToken(environmentVaultToken, 'OpenBao')
          await configureOpenBaoPki(stackState, vaultToken, environmentRootCaPassphrase)
          return
        }
        if (stack === 'litellm') {
          const vaultToken = await getOpenTofuApiToken(environmentVaultToken, 'OpenBao')
          const masterKey = await startLiteLlm(stackState, vaultToken)
          await configureLiteLlmGateway(stackState, vaultToken, masterKey, reauthorize)
          process.stdout.write('LiteLLM is ready at https://litellm.lan/ui/.\n')
          return
        }

        await prepareOpenTofuState(context)
        await startComposeService(context, 'opentofu-state-postgres', {
          environment: { OPENTOFU_POSTGRESQL_PASSWORD: postgresPassword },
        })
        if (!await openTofuCheckConnection(context, postgresPassword)) {
          throw new Error('Could not connect to PostgreSQL for OpenTofu state.')
        }

        // OpenBao
        const openBao = await startOpenBao(rootDir, getEnvironmentVariable)

        await initializeStack(openBaoBaseStack, stackState)
        const existingStateEncryption = await checkStackEncryption(openBaoBaseStack, stackState)

        const vaultToken = await getOpenTofuApiToken(environmentVaultToken, 'OpenBao')
        if (existingStateEncryption === 'empty') {
          await assertOpenBaoNamespaceAbsent(rootDir, vaultToken)
        }
        const openBaoApplied = await applyApprovedStackPlan('OpenBao base stack', openBaoBaseStack, stackState, {
          VAULT_ADDR: OPEN_BAO_URL,
          VAULT_TOKEN: vaultToken,
        })
        const stateEncryption = openBaoApplied ? 'verified' : existingStateEncryption

        process.stdout.write('OpenTofu database is ready.\n')
        process.stdout.write(stateEncryption === 'verified'
          ? 'OpenTofu state encryption passphrase verified.\n'
          : 'OpenTofu state is empty. The encryption passphrase is still unverified.\n')
        process.stdout.write(openBao === 'initialized'
          ? 'OpenBao initialized and unsealed.\n'
          : 'Previously initialized OpenBao is unsealed.\n')

        await configureOpenBaoPki(stackState, vaultToken, environmentRootCaPassphrase)

        // Nginx
        await prepareNginx(context)
        await startComposeService(context, 'nginx', { reconcile: true })
        process.stdout.write('Nginx is ready at https://infra.lan/\n')

        // Authentik
        const authentikToken = await startAuthentik(context, vaultToken, getEnvironmentVariable('AUTHENTIK_BOOTSTRAP_EMAIL'))
        process.stdout.write(`Authentik is ready at https://authentik.lan/. Administrator credentials are stored in OpenBao at ${authentikCredentialsLocation}.\n`)

        await initializeStack(authentikDaguStack, stackState)
        const token = await getOpenTofuApiToken(getEnvironmentVariable('AUTHENTIK_TOKEN') ?? authentikToken, 'Authentik')
        await applyApprovedStackPlan('Authentik Dagu stack', authentikDaguStack, stackState, {
          AUTHENTIK_URL,
          AUTHENTIK_TOKEN: token,
        })
        const rootCertificatePath = join(rootDir, rootCaPemPath)
        await initializeEmbeddedOutpostHost(rootCertificatePath, authentikToken)
        await verifyDaguGateway(rootCertificatePath)
        process.stdout.write('Dagu is protected by Authentik through Nginx.\n')

        // Dagu
        await prepareDagu(context)
        await startComposeService(context, 'dagu', { reconcile: true })
        process.stdout.write('Dagu is ready.\n')

        const masterKey = await startLiteLlm(stackState, vaultToken, token)
        const langfuseFailure = await startLangfuse(stackState, vaultToken, { authentikToken: token }).catch((error: unknown) => {
          if (error instanceof BootstrapCancelledError) {
            throw error
          }
          return { error }
        })
        await configureLiteLlmGateway(stackState, vaultToken, masterKey)
        process.stdout.write('LiteLLM is ready at https://litellm.lan/ui/.\n')
        if (langfuseFailure) {
          throw langfuseFailure.error
        }
        await startVerdaccio(context, vaultToken)
      }
      catch (error) {
        if (!(error instanceof BootstrapCancelledError)) {
          throw error
        }
        process.exitCode = 130
      }
    })
}
