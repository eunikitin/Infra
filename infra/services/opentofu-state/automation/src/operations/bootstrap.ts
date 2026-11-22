import type { BootstrapOperation } from '@infra/core'
import { constants, copyFile, mkdir, readFile } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'

export interface OpenTofuStateBootstrapResult {
  service: 'opentofu-state'
  status: 'prepared'
}

function errorCode(error: unknown): unknown {
  return typeof error === 'object' && error !== null && 'code' in error
    ? error.code
    : undefined
}

async function readOrCreateEnv(envPath: string, templatePath: string): Promise<string> {
  try {
    return await readFile(envPath, 'utf8')
  }
  catch (error) {
    if (errorCode(error) !== 'ENOENT') {
      throw error
    }
  }

  try {
    await copyFile(templatePath, envPath, constants.COPYFILE_EXCL)
  }
  catch (error) {
    if (errorCode(error) !== 'EEXIST') {
      throw error
    }
  }

  return readFile(envPath, 'utf8')
}

export const bootstrap: BootstrapOperation<OpenTofuStateBootstrapResult> = async (context) => {
  if (!isAbsolute(context.rootDir)) {
    throw new Error('opentofu-state bootstrap requires an absolute rootDir.')
  }

  const envPath = join(context.rootDir, 'secrets/opentofu-state/.env')
  const templatePath = join(context.rootDir, 'infra/services/opentofu-state/.env.example')
  let env: string
  try {
    await mkdir(dirname(envPath), { recursive: true })
    await mkdir(join(context.rootDir, 'data/opentofu-state/postgres'), { recursive: true })
    env = await readOrCreateEnv(envPath, templatePath)
  }
  catch (error) {
    const code = errorCode(error)
    const detail = typeof code === 'string' && /^[A-Z][A-Z0-9_]*$/.test(code)
      ? ` (${code})`
      : ''
    throw new Error(`Could not prepare opentofu-state directories and credentials${detail}.`)
  }

  // The password is a literal value, including any # or $ characters.
  const assignments = env
    .replace(/^\uFEFF/, '')
    .split(/\r\n?|\n/)
    .filter((line) => {
      const trimmed = line.trim()
      return trimmed !== '' && !trimmed.startsWith('#')
    })
  if (assignments.length !== 1 || !/^POSTGRES_PASSWORD=[^\s"'\p{Cc}]+$/u.test(assignments[0])) {
    throw new Error('Set exactly one nonempty POSTGRES_PASSWORD without spaces, quotes, or control characters in secrets/opentofu-state/.env.')
  }

  return { service: 'opentofu-state', status: 'prepared' }
}
