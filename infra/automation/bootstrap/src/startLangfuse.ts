import type { OperationContext } from '@infra/core'
import process from 'node:process'
import { getLangfuseEnvironment } from '@infra/service-langfuse'
import { promptSecret } from './helpers/promptSecret'
import { startComposeService } from './helpers/startComposeService'

export async function startLangfuse(context: OperationContext, environmentVaultToken?: string): Promise<void> {
  const configuredToken = environmentVaultToken?.trim()
  if (!configuredToken && (!process.stdin.isTTY || !process.stderr.isTTY)) {
    throw new Error('Set OPENBAO_ROOT_TOKEN or VAULT_TOKEN to bootstrap Langfuse without an interactive terminal.')
  }
  const vaultToken = await promptSecret({
    message: 'OpenBao API token',
    validate: value => value?.trim() && !/\s/.test(value.trim())
      ? undefined
      : 'Enter a valid OpenBao API token.',
  }, configuredToken)

  const environment = await getLangfuseEnvironment(context, vaultToken.trim())
  await startComposeService(context, ['langfuse-web', 'langfuse-worker'], { environment, reconcile: true })
  process.stdout.write('Langfuse web and worker are ready.\n')
}
