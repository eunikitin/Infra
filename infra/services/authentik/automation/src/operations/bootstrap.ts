import type { BootstrapOperation } from '@infra/core'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

export interface AuthentikBootstrapResult {
  service: 'authentik'
  status: 'prepared'
}

export const bootstrap: BootstrapOperation<AuthentikBootstrapResult> = async ({ rootDir }) => {
  await mkdir(join(rootDir, 'data/authentik/postgres'), { mode: 0o700, recursive: true })
  await mkdir(join(rootDir, 'data/authentik/storage'), { mode: 0o700, recursive: true })
  return { service: 'authentik', status: 'prepared' }
}
