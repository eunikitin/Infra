import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { raftDataDir } from '../openBaoPaths'

export async function prepareRaftDataDir(rootDir: string): Promise<void> {
  await mkdir(join(rootDir, raftDataDir), { recursive: true })
}
