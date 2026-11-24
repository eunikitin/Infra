import type { OperationContext } from '@infra/core'
import process from 'node:process'
import { queryPostgreSql } from '../queryPostgreSql'

export async function checkConnection(
  context: OperationContext,
  postgresPassword = process.env.OPENTOFU_POSTGRESQL_PASSWORD ?? '',
): Promise<boolean> {
  return await queryPostgreSql(context, postgresPassword, 'SELECT TRUE')
}
