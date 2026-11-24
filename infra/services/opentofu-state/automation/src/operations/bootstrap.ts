import type { BootstrapOperation } from '@infra/core'
import { preparePostgreSqlDataDir } from '../lib/bootstrap/preparePostgreSqlDataDir'

export interface OpenTofuStateBootstrapResult {
  service: 'opentofu-state'
  status: 'prepared'
}

export const bootstrap: BootstrapOperation<OpenTofuStateBootstrapResult> = async (context) => {
  await preparePostgreSqlDataDir(context.rootDir)
  return { service: 'opentofu-state', status: 'prepared' }
}
