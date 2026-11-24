import type { OperationContext } from '@infra/core'
import type { OpenTofuStateHealthResult } from '../lib/readEncryptedState'
import process from 'node:process'
import { checkConnection } from '../lib/health/checkConnection'
import { checkEncryption } from '../lib/health/checkEncryption'

export async function health(
  context: OperationContext,
  postgresPassword = process.env.OPENTOFU_POSTGRESQL_PASSWORD,
  passphrase = process.env.OPENTOFU_STATE_ENCRYPTION_PASSPHRASE,
): Promise<OpenTofuStateHealthResult> {
  await checkConnection(context, postgresPassword)
  return checkEncryption(context, postgresPassword, passphrase)
}
