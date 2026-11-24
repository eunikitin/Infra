import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

export async function prepareRaftDataDir(rootDir: string): Promise<void> {
  await mkdir(join(rootDir, 'data/openbao/raft'), { recursive: true })
}
