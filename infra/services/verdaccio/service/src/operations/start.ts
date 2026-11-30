import type { OperationContext } from '@infra/core'
import { runCompose } from '@infra/docker'
import { composeEnvironment, verdaccioComposeOptions } from '../lib/compose'
import { readConfigurationSha256, requireFile } from '../lib/configuration'
import { prepareStorage } from '../lib/storage'
import { getConfigYamlPath, getHtpasswdPath } from '../paths'

export async function start(context: OperationContext): Promise<void> {
  await Promise.all([
    requireFile(getConfigYamlPath(context)),
    requireFile(getHtpasswdPath(context)),
  ])
  const configSha256 = await readConfigurationSha256(context)

  await prepareStorage(context)
  const environment = await composeEnvironment(context, configSha256)
  await runCompose([
    'up',
    '--no-deps',
    '--wait',
    'verdaccio',
  ], verdaccioComposeOptions(context, environment))
}
