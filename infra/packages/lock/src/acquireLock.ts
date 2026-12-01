import { mkdir, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import lockfile from 'proper-lockfile'

export async function acquireLock(
  path: string,
  signal?: AbortSignal,
): Promise<() => Promise<void>> {
  signal?.throwIfAborted()
  if (!isAbsolute(path)) {
    throw new Error(`Expected an absolute lock path. Received "${path}".`)
  }
  const directory = dirname(path)
  await mkdir(directory, { recursive: true })
  const lockPath = join(await realpath(directory), basename(path))

  while (true) {
    signal?.throwIfAborted()
    let release: () => Promise<void>
    try {
      release = await lockfile.lock(lockPath, {
        lockfilePath: lockPath,
        realpath: false,
        retries: 0,
        stale: 60_000,
      })
    }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ELOCKED') {
        throw error
      }
      await delay(1_000, undefined, { signal })
      continue
    }

    if (signal?.aborted) {
      await release()
      signal.throwIfAborted()
    }
    return release
  }
}
