import { execFile } from 'node:child_process'
import { lstat, realpath, rm } from 'node:fs/promises'
import { isAbsolute, join, relative } from 'node:path'
import { promisify } from 'node:util'
import { keysFile, raftDataDir } from '../openBaoPaths'

const executeFile = promisify(execFile)

async function hasExpectedPath(path: string, kind: 'directory' | 'file'): Promise<boolean> {
  const stat = await lstat(path).catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return undefined
    }
    throw error
  })
  if (!stat) {
    return false
  }

  const matches = kind === 'directory'
    ? stat.isDirectory()
    : stat.isFile()
  if (!matches || relative(path, await realpath(path)) !== '') {
    throw new Error(`OpenBao reset expected a ${kind} at ${path}.`)
  }
  return true
}

export async function removeOpenBaoStorage(rootDir: string): Promise<void> {
  if (!isAbsolute(rootDir)) {
    throw new Error('OpenBao reset requires an absolute rootDir.')
  }

  const root = await realpath(rootDir)
  const raftPath = join(root, raftDataDir)
  const keysPath = join(root, keysFile)
  const [hasRaft, hasKeys] = await Promise.all([
    hasExpectedPath(raftPath, 'directory'),
    hasExpectedPath(keysPath, 'file'),
  ])
  if (!hasRaft && !hasKeys) {
    return
  }

  const { stdout } = await executeFile('docker', [
    'ps',
    '--quiet',
    '--filter',
    'label=com.docker.compose.service=openbao',
  ], { cwd: root, windowsHide: true, timeout: 10_000 }).catch(() => {
    throw new Error('Could not check whether the OpenBao container is stopped.')
  })
  if (stdout.trim()) {
    throw new Error('Stop the openbao container before resetting its storage.')
  }

  if (hasRaft) {
    await rm(raftPath, { recursive: true, force: true })
  }
  if (hasKeys) {
    await rm(keysPath, { force: true })
  }
}
