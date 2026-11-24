import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

export async function createLogsDir(rootDir: string): Promise<void> {
  await mkdir(join(rootDir, 'logs/nginx'), { recursive: true })
}
