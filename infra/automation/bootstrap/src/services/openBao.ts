import type { OperationContext } from '@infra/core'
import type { OpenBaoBootstrapResult } from '@infra/service-openbao'
import { bootstrap, prepareRaftDataDir } from '@infra/service-openbao'
import { startComposeService } from './startComposeService'

export async function bootstrapOpenBao(context: OperationContext): Promise<OpenBaoBootstrapResult['status']> {
  await prepareRaftDataDir(context.rootDir)
  await startComposeService(context, 'openbao')
  const { status } = await bootstrap(context)
  return status
}
