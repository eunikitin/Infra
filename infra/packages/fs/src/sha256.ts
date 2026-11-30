import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'

export function sha256(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex')
}

export async function fileSha256(path: string, signal?: AbortSignal): Promise<string> {
  return sha256(await readFile(path, { signal }))
}
