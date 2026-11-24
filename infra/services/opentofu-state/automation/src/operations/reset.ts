import type { ServiceOperation } from '@infra/core'
import { preparePostgreSqlDataDir } from '../lib/bootstrap/preparePostgreSqlDataDir'
import { removePostgreSqlDataDir } from '../lib/reset/removePostgreSqlDataDir'

export interface OpenTofuStateResetResult {
  service: 'opentofu-state'
  status: 'reset'
}

export const reset: ServiceOperation<OpenTofuStateResetResult> = async (context) => {
  await removePostgreSqlDataDir(context.rootDir)
  await preparePostgreSqlDataDir(context.rootDir)
  return { service: 'opentofu-state', status: 'reset' }
}
