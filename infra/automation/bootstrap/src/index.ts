import type { OpenTofuStack, OpenTofuStateOptions } from '@infra/opentofu'
import type { Command } from 'commander'
import { Buffer } from 'node:buffer'
import { mkdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { parseEnv } from 'node:util'
import { confirm, isCancel, password } from '@clack/prompts'
import { assertOpenBaoNamespaceAbsent, bootstrapPkiCertificates, openBaoBaseStack, openBaoPkiStack, readNginxDnsNames, recoveryRootPath } from '@infra/env-openbao'
import { applyStack, checkStackEncryption, initializeStack, planStack } from '@infra/opentofu'
import { getVaultSealStatus, initializeVault as openBaoInitializeVault, prepareRaftDataDir, unsealVault } from '@infra/service-openbao'
import { checkConnection as openTofuCheckConnection, bootstrap as prepareOpenTofuState } from '@infra/service-opentofu-state'
import { Argument, Option } from 'commander'
import authentikDaguStack from '../../../environment/authentik/stacks/dagu/stack.json' with { type: 'json' }
import { startComposeService } from './startComposeService'

const bootstrapCancelled = new Error('Bootstrap cancelled.')
const openBaoAddress = 'http://openbao:8200'

async function promptSecret(options: Parameters<typeof password>[0]): Promise<string> {
  const value = await password({ ...options, output: process.stderr })
  if (isCancel(value)) {
    throw bootstrapCancelled
  }
  return value
}

async function readLiteLlmMasterKey(rootDir: string): Promise<string> {
  const envPath = 'infra/services/litellm/.env'
  const contents = await readFile(join(rootDir, envPath), 'utf8').catch(() => {
    throw new Error(`Could not read the existing LiteLLM configuration in ${envPath}.`)
  })
  const key = parseEnv(contents).LITELLM_MASTER_KEY
  if (!key?.trim() || /[\0\r\n]/.test(key)) {
    throw new Error(`Set a nonempty, single-line LITELLM_MASTER_KEY in ${envPath}.`)
  }
  return key
}

async function applyApprovedStackPlan(
  name: string,
  stack: OpenTofuStack,
  state: OpenTofuStateOptions,
  providerEnv: Record<string, string>,
  variables: Record<string, string> = {},
): Promise<boolean> {
  const planPath = await planStack(stack, state, {
    ...providerEnv,
    ...variables,
  })
  if (planPath === undefined) {
    return false
  }

  const approved = await confirm({
    message: `Apply the saved ${name} plan?`,
    initialValue: false,
    output: process.stderr,
  })
  if (approved !== true) {
    throw bootstrapCancelled
  }

  await applyStack(stack, state, providerEnv, planPath)
  if (await checkStackEncryption(stack, state) !== 'verified') {
    throw new Error(`The ${name} plan was applied, but its encrypted state could not be verified.`)
  }
  return true
}

async function getApiToken(environmentToken: string | undefined, service: string): Promise<string> {
  return environmentToken?.trim() || (await promptSecret({
    message: `${service} API token for OpenTofu`,
    validate: value => value?.trim() && !/\s/.test(value.trim())
      ? undefined
      : `Enter a valid ${service} API token.`,
  })).trim()
}

async function startOpenBao(rootDir: string): ReturnType<typeof openBaoInitializeVault> {
  await prepareRaftDataDir(rootDir)
  await startComposeService({ rootDir }, 'openbao')
  const openBao = await openBaoInitializeVault(rootDir)
  const seal = await getVaultSealStatus(rootDir)

  if (!seal.initialized) {
    throw new Error('OpenBao initialization could not be confirmed.')
  }

  if (openBao === 'initialized') {
    process.stderr.write('OpenBao initialized. Keys saved to secrets/openbao/keys.txt under the Infra root.\n')
  }

  if (seal.sealed) {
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
  return openBao
}

async function configureOpenBaoPki(state: OpenTofuStateOptions, vaultToken: string): Promise<void> {
  const dnsNames = await readNginxDnsNames(state.rootDir)
  await initializeStack(openBaoPkiStack, state)
  await checkStackEncryption(openBaoPkiStack, state)
  await applyApprovedStackPlan('OpenBao PKI stack', openBaoPkiStack, state, {
    VAULT_ADDR: openBaoAddress,
    VAULT_TOKEN: vaultToken,
  }, {
    TF_VAR_nginx_dns_names: JSON.stringify(dnsNames),
  })
  process.stdout.write('OpenBao PKI mount, nginx role and signing policy are configured.\n')
  const { fingerprint, recoveryFileMatches, nginx } = await bootstrapPkiCertificates({ rootDir: state.rootDir, vaultToken }, {
    async requestPassphrase(purpose) {
      if (purpose === 'import') {
        return promptSecret({
          message: `Passphrase for ${recoveryRootPath}`,
          validate: value => value ? undefined : 'Enter the recovery passphrase.',
        })
      }
      const passphrase = await promptSecret({
        message: 'Choose a passphrase for the new root CA recovery file',
        validate: value => !value || /[\0\r\n]/.test(value) || Buffer.byteLength(value) > 1023
          ? 'Enter a nonempty, single-line passphrase of at most 1023 UTF-8 bytes.'
          : undefined,
      })
      await promptSecret({
        message: 'Confirm the root CA recovery passphrase',
        validate: value => value === passphrase
          ? undefined
          : 'Passphrases do not match.',
      })
      return passphrase
    },
    async confirmReplacement(openBaoFingerprint, diskFingerprint) {
      process.stderr.write(`OpenBao SHA-256: ${openBaoFingerprint}\nDisk SHA-256:    ${diskFingerprint}\n`)
      const replace = await confirm({
        message: 'Import the root from disk and make it active in OpenBao? [Y/n]',
        initialValue: true,
        output: process.stderr,
      })
      if (isCancel(replace)) {
        throw bootstrapCancelled
      }
      return replace
    },
  }, dnsNames)
  process.stdout.write(`Active root CA SHA-256: ${fingerprint}\nPublic certificates: data/pki/trust/root_ca.crt (PEM), data/pki/trust/root_ca.cer (DER).\n`)
  if (recoveryFileMatches) {
    process.stdout.write(`Back up ${recoveryRootPath} and its passphrase securely. Verify the backup, then delete the local recovery file.\n`)
  }
  process.stdout.write(`Nginx certificate ${nginx.status} in data/pki/tls/nginx.pem. Valid until ${nginx.validTo.toISOString()}.\n`)
}

export function registerBootstrapCommand(program: Command): void {
  program
    .command('bootstrap')
    .description('Bootstrap OpenTofu state, OpenBao and Nginx')
    .addArgument(new Argument('[stack]', 'Configure only this stack on an existing installation').choices(['pki']))
    .addOption(new Option('--root <path>', 'Infra repository root (defaults to the current directory)').env('INFRA_ROOT'))
    .option('--authentik', 'Also configure Dagu in Authentik')
    .action(async (stack: 'pki' | undefined, { root, authentik }: { root?: string, authentik?: boolean }) => {
      if (stack && authentik) {
        throw new Error('Use --authentik with the full bootstrap or specify pki alone.')
      }
      if (!process.stdin.isTTY || !process.stderr.isTTY) {
        throw new Error('infra bootstrap requires an interactive terminal to read secrets.')
      }

      try {
        // OpenTofu
        const postgresPassword = await promptSecret({
          message: 'OpenTofu database password',
          validate: value => !value || /[\0\r\n]/.test(value)
            ? 'Enter a nonempty, single-line PostgreSQL password.'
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
        const stackState = { rootDir, postgresPassword, stateEncryptionPassphrase }
        if (stack === 'pki') {
          await configureOpenBaoPki(stackState, await getApiToken(process.env.VAULT_TOKEN, 'OpenBao'))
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
        const openBao = await startOpenBao(rootDir)

        await initializeStack(openBaoBaseStack, stackState)
        const existingStateEncryption = await checkStackEncryption(openBaoBaseStack, stackState)

        const litellmMasterKey = await readLiteLlmMasterKey(rootDir)
        const vaultToken = await getApiToken(process.env.VAULT_TOKEN, 'OpenBao')
        if (existingStateEncryption === 'empty') {
          await assertOpenBaoNamespaceAbsent(rootDir, vaultToken)
        }
        const openBaoApplied = await applyApprovedStackPlan('OpenBao base stack', openBaoBaseStack, stackState, {
          VAULT_ADDR: openBaoAddress,
          VAULT_TOKEN: vaultToken,
        }, { TF_VAR_litellm_master_key: litellmMasterKey })
        const stateEncryption = openBaoApplied ? 'verified' : existingStateEncryption

        process.stdout.write('OpenTofu database is ready.\n')
        process.stdout.write(stateEncryption === 'verified'
          ? 'OpenTofu state encryption passphrase verified.\n'
          : 'OpenTofu state is empty. The encryption passphrase is still unverified.\n')
        process.stdout.write(openBao === 'initialized'
          ? 'OpenBao initialized and unsealed.\n'
          : 'Previously initialized OpenBao is unsealed.\n')

        await configureOpenBaoPki(stackState, vaultToken)

        await mkdir(join(rootDir, 'data/nginx'), { recursive: true })
        await startComposeService(context, 'nginx', { reconcile: true })
        process.stdout.write('Nginx is ready at https://infra.lan/\n')

        if (authentik) {
          await initializeStack(authentikDaguStack, stackState)
          await checkStackEncryption(authentikDaguStack, stackState)
          const token = await getApiToken(process.env.AUTHENTIK_TOKEN, 'Authentik')
          await applyApprovedStackPlan('Authentik Dagu stack', authentikDaguStack, stackState, {
            AUTHENTIK_URL: 'http://authentik:9000',
            AUTHENTIK_TOKEN: token,
          })
          process.stdout.write('Dagu is configured in Authentik and attached to the embedded outpost.\n')
        }
      }
      catch (error) {
        if (error !== bootstrapCancelled) {
          throw error
        }
        process.exitCode = 130
      }
    })
}
