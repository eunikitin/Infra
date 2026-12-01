import { acquireLock } from './acquireLock'

export async function withLock<T>(
  path: string,
  callback: () => T | Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  const release = await acquireLock(path, signal)
  try {
    signal?.throwIfAborted()
    return await callback()
  }
  finally {
    await release()
  }
}
