import type { ConfigurationChanges, OperationContext } from '@infra/core'
import { getComposeConfigHash } from '@infra/docker'
import { sha256 } from '@infra/fs'
import { composeEnvironment, verdaccioComposeOptions } from '../lib/compose'

export interface DesiredState {
  readonly configSha256: string
  readonly composeHash: string
}

export async function getDesiredState(
  context: OperationContext,
  changes: ConfigurationChanges,
): Promise<DesiredState> {
  const configuration = changes.get('config.yaml')

  if (!configuration || configuration.type === 'deleted') {
    throw new Error('Expected generated Verdaccio config.yaml.')
  }

  const configSha256 = sha256(configuration.after)
  const environment = await composeEnvironment(context, configSha256)

  const composeHash = await getComposeConfigHash(
    'verdaccio',
    verdaccioComposeOptions(context, environment),
  )

  return { configSha256, composeHash }
}
