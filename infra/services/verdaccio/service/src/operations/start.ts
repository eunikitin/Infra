import type { OperationContext } from '@infra/core'
import { runCompose } from '@infra/docker'
import { fileSha256, requireNonEmptyFile } from '@infra/fs'
import { composeEnvironment, verdaccioComposeOptions } from '../lib/compose'
import { prepareStorage } from '../lib/storage'
import { getConfigYamlPath, getHtpasswdPath } from '../paths'

export async function start(context: OperationContext): Promise<void> {
  const configPath = getConfigYamlPath(context.paths.root)
  await Promise.all([
    requireNonEmptyFile(configPath),
    requireNonEmptyFile(getHtpasswdPath(context.paths.root)),
  ])
  const configSha256 = await fileSha256(configPath, context.signal)

  await prepareStorage(context)
  const environment = await composeEnvironment(context, configSha256)
  await runCompose([
    'up',
    '--no-deps',
    '--wait',
    'verdaccio',
  ], verdaccioComposeOptions(context, environment))
}
