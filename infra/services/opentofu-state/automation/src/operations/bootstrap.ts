import type { BootstrapOperation } from '@infra/core'
import { mkdir } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'

export interface OpenTofuStateBootstrapResult {
  service: 'opentofu-state'
  status: 'prepared'
}

export const bootstrap: BootstrapOperation<OpenTofuStateBootstrapResult> = async (context) => {
  if (!isAbsolute(context.rootDir)) {
    throw new Error('opentofu-state bootstrap requires an absolute rootDir.')
  }

  try {
    await mkdir(join(context.rootDir, 'data/opentofu-state/pgdata'), { recursive: true })
  }
  catch (error) {
    const detail = error instanceof Error && 'code' in error && typeof error.code === 'string' && /^[A-Z][A-Z0-9_]*$/.test(error.code)
      ? ` (${error.code})`
      : ''
    throw new Error(`Could not prepare the opentofu-state data directory${detail}.`)
  }

  return { service: 'opentofu-state', status: 'prepared' }
}
