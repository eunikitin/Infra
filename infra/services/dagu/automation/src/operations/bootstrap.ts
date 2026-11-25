import type { BootstrapOperation } from '@infra/core'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

export interface DaguBootstrapResult {
  service: 'dagu'
  status: 'prepared'
}

export const bootstrap: BootstrapOperation<DaguBootstrapResult> = async ({ rootDir }) => {
  await mkdir(join(rootDir, 'data/dagu'), { mode: 0o700, recursive: true })
  await mkdir(join(rootDir, 'logs/dagu'), { mode: 0o700, recursive: true })
  return { service: 'dagu', status: 'prepared' }
}
