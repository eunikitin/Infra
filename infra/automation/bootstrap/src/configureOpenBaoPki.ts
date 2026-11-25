import type { OpenTofuStateOptions } from '@infra/opentofu'
import { Buffer } from 'node:buffer'
import { join } from 'node:path'
import process from 'node:process'
import { confirm, isCancel } from '@clack/prompts'
import { bootstrapPkiCertificates, nginxTlsPath, openBaoPkiStack, recoveryRootPath, rootCaDerPath, rootCaPemPath } from '@infra/env-openbao'
import { readHostNames } from '@infra/hosts'
import { checkStackEncryption, initializeStack } from '@infra/opentofu'
import { OPEN_BAO_URL } from './configs/urls.config'
import { BootstrapCancelledError } from './errors/BootstrapCancelled.error'
import { applyApprovedStackPlan } from './helpers/applyApprovedStackPlan'
import { promptSecret } from './helpers/promptSecret'

export async function configureOpenBaoPki(state: OpenTofuStateOptions, vaultToken: string, environmentRootCaPassphrase?: string): Promise<void> {
  const dnsNames = await readHostNames(join(state.rootDir, 'infra/hosts.example'))
  await initializeStack(openBaoPkiStack, state)
  await checkStackEncryption(openBaoPkiStack, state)
  await applyApprovedStackPlan('OpenBao PKI stack', openBaoPkiStack, state, {
    VAULT_ADDR: OPEN_BAO_URL,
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
        }, environmentRootCaPassphrase)
      }
      const passphrase = await promptSecret({
        message: 'Choose a passphrase for the new root CA recovery file',
        validate: value => !value || /[\0\r\n]/.test(value) || Buffer.byteLength(value) > 1023
          ? 'Enter a nonempty, single-line passphrase of at most 1023 UTF-8 bytes.'
          : undefined,
      }, environmentRootCaPassphrase)
      await promptSecret({
        message: 'Confirm the root CA recovery passphrase',
        validate: value => value === passphrase
          ? undefined
          : 'Passphrases do not match.',
      }, environmentRootCaPassphrase)
      return passphrase
    },
    async confirmReplacement(openBaoFingerprint, diskFingerprint) {
      process.stderr.write(`OpenBao SHA-256: ${openBaoFingerprint}\nDisk SHA-256:    ${diskFingerprint}\n`)
      const replace = await confirm({
        message: 'Import the root from disk and make it active in OpenBao? [Y/n]',
        initialValue: false,
        output: process.stderr,
      })
      if (isCancel(replace)) {
        throw new BootstrapCancelledError()
      }
      return replace
    },
  }, dnsNames)
  process.stdout.write(`Active root CA SHA-256: ${fingerprint}\nPublic certificates: ${rootCaPemPath} (PEM), ${rootCaDerPath} (DER).\n`)
  if (recoveryFileMatches) {
    process.stdout.write(`Back up ${recoveryRootPath} and its passphrase securely. Verify the backup, then delete the local recovery file.\n`)
  }
  process.stdout.write(`Nginx certificate ${nginx.status} in ${nginxTlsPath}. Valid until ${nginx.validTo.toISOString()}.\n`)
}
