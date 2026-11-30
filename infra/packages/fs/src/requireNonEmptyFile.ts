import { stat } from 'node:fs/promises'

export async function requireNonEmptyFile(path: string): Promise<void> {
  const details = await stat(path)
  if (!details.isFile() || details.size === 0) {
    throw new Error(`Expected a non-empty file at ${path}.`)
  }
}
