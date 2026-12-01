import type { ExtensionSource, OperationContext } from '@infra/core'
import { mkdir, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import lockfile from 'proper-lockfile'
import { applyConfigurationPlan } from './applyConfigurationPlan'
import { generateConfigurationPlan } from './generateConfigurationPlan'

export async function sync(
  context: OperationContext,
  consumers: readonly ExtensionSource[],
): Promise<void> {
  context.signal?.throwIfAborted()
  const root = await realpath(context.rootPath)
  const directory = join(root, '.local')
  await mkdir(directory, { recursive: true })

  context.signal?.throwIfAborted()
  const release = await lockfile.lock(root, {
    lockfilePath: join(directory, 'operation.lock'),
    stale: 60_000,
    retries: 0,
  }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ELOCKED') {
      throw new Error('Another infrastructure operation is in progress.', { cause: error })
    }
    throw error
  })

  try {
    context.signal?.throwIfAborted()
    const plan = await generateConfigurationPlan(context, consumers)
    await applyConfigurationPlan(context, plan)
  }
  finally {
    await release()
  }
}
