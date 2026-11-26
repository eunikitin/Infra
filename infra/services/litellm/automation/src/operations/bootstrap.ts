import type { BootstrapOperation } from '@infra/core'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

export const liteLlmPostgresDataDir = 'data/litellm/postgres'

export interface LiteLlmBootstrapResult {
  service: 'litellm'
  status: 'prepared'
}

export const bootstrap: BootstrapOperation<LiteLlmBootstrapResult> = async ({ rootDir }) => {
  await mkdir(join(rootDir, liteLlmPostgresDataDir), { mode: 0o700, recursive: true })
  return { service: 'litellm', status: 'prepared' }
}
