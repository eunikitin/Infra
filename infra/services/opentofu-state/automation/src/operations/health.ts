import type { OperationContext } from '@infra/core'
import type { OpenTofuStateHealthResult } from '../lib/readEncryptedState'
import { isAbsolute } from 'node:path'
import process from 'node:process'
import { queryPostgreSql } from '../lib/queryPostgreSql'
import { readEncryptedState } from '../lib/readEncryptedState'

export async function health(
  context: OperationContext,
  postgresPassword = process.env.OPENTOFU_POSTGRESQL_PASSWORD,
  passphrase = process.env.OPENTOFU_STATE_ENCRYPTION_PASSPHRASE,
): Promise<OpenTofuStateHealthResult> {
  if (!isAbsolute(context.rootDir)) {
    throw new Error('opentofu-state health requires an absolute rootDir.')
  }
  if (!postgresPassword) {
    throw new Error('Set OPENTOFU_POSTGRESQL_PASSWORD to run the PostgreSQL health check independently.')
  }

  const hasTable = await queryPostgreSql(context, postgresPassword, `SELECT to_regclass('openbao_base.states') IS NOT NULL`)
  if (!hasTable) {
    return 'empty'
  }

  const hasState = await queryPostgreSql(context, postgresPassword, `SELECT EXISTS (SELECT 1 FROM openbao_base.states WHERE name = 'default')`)
  if (!hasState) {
    return 'empty'
  }
  if (!passphrase) {
    throw new Error('Set OPENTOFU_STATE_ENCRYPTION_PASSPHRASE to check existing OpenTofu state independently.')
  }

  return readEncryptedState(context, postgresPassword, passphrase)
}
