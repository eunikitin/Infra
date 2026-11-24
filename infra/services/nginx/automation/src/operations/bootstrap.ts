import type { BootstrapOperation } from '@infra/core'
import { createLogsDir } from '../lib/bootstrap/createLogsDir'

export interface NginxBootstrapResult {
  service: 'nginx'
  status: 'prepared'
}

export const bootstrap: BootstrapOperation<NginxBootstrapResult> = async ({ rootDir }) => {
  await createLogsDir(rootDir)
  return { service: 'nginx', status: 'prepared' }
}
