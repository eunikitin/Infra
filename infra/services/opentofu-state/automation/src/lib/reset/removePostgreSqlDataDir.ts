import { execFile } from 'node:child_process'
import { lstat, realpath, rm } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import { postgreSqlDataDir } from '../postgreSqlDataDir'
import { serviceName } from '../queryPostgreSql'

const executeFile = promisify(execFile)

export async function removePostgreSqlDataDir(rootDir: string): Promise<void> {
  if (!isAbsolute(rootDir)) {
    throw new Error('opentofu-state reset requires an absolute rootDir.')
  }

  const root = await realpath(rootDir)
  const dataDir = join(root, postgreSqlDataDir)
  const stat = await lstat(dataDir).catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return undefined
    }
    throw error
  })
  if (!stat) {
    return
  }
  if (!stat.isDirectory() || await realpath(dataDir) !== dataDir) {
    throw new Error('The opentofu-state data path must be a directory at its expected location.')
  }

  const { stdout } = await executeFile('docker', [
    'ps',
    '--quiet',
    '--filter',
    `label=com.docker.compose.service=${serviceName}`,
  ], { cwd: root, windowsHide: true, timeout: 10_000 }).catch(() => {
    throw new Error('Could not check whether the opentofu-state PostgreSQL container is stopped.')
  })
  if (stdout.trim()) {
    throw new Error(`Stop ${serviceName} before resetting its data directory.`)
  }

  await rm(dataDir, { recursive: true, force: true })
}
