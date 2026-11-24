import { mkdir } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { postgreSqlDataDir } from '../postgreSqlDataDir'

export async function preparePostgreSqlDataDir(rootDir: string): Promise<void> {
  if (!isAbsolute(rootDir)) {
    throw new Error('opentofu-state bootstrap requires an absolute rootDir.')
  }

  try {
    await mkdir(join(rootDir, postgreSqlDataDir), { recursive: true })
  }
  catch (error) {
    const detail = error instanceof Error && 'code' in error && typeof error.code === 'string' && /^[A-Z][A-Z0-9_]*$/.test(error.code)
      ? ` (${error.code})`
      : ''
    throw new Error(`Could not prepare the opentofu-state data directory${detail}.`)
  }
}
