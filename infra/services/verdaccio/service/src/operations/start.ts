import type { OperationContext } from '@infra/core'
import { join } from 'node:path'
import { composeEnvironment, runVerdaccioCompose } from '../lib/compose'
import { configurationPath, readConfigurationSha256, requireFile } from '../lib/configuration'
import { prepareStorage } from '../lib/storage'

export async function start(context: OperationContext): Promise<void> {
  await Promise.all([
    requireFile(configurationPath(context)),
    requireFile(join(context.paths.data, 'verdaccio', 'htpasswd')),
  ])
  const configSha256 = await readConfigurationSha256(context)

  await prepareStorage(context)
  const environment = await composeEnvironment(context, configSha256)
  await runVerdaccioCompose(context, [
    'up',
    '--no-deps',
    '--wait',
    'verdaccio',
  ], environment)
}
