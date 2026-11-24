import type { ServiceOperation } from '@infra/core'
import { removeOpenBaoStorage } from '../lib/reset/removeOpenBaoStorage'

export interface OpenBaoResetResult {
  service: 'openbao'
  status: 'reset'
}

export const reset: ServiceOperation<OpenBaoResetResult> = async ({ rootDir }) => {
  await removeOpenBaoStorage(rootDir)
  return { service: 'openbao', status: 'reset' }
}
