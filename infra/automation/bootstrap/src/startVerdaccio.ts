import type { OperationContext } from '@infra/core'
import type { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { get } from 'node:https'
import { join } from 'node:path'
import process from 'node:process'
import { setTimeout as delay } from 'node:timers/promises'
import { rootCaPemPath } from '@infra/env-openbao'
import { bootstrap as prepareNginx } from '@infra/service-nginx'
import { bootstrap as prepareVerdaccio, prepareVerdaccioCredentials } from '@infra/service-verdaccio'
import { startComposeService } from './helpers/startComposeService'

const hostname = 'verdaccio.lan'

function endpointReady(ca: Buffer, path: string, contentType: string): Promise<boolean> {
  return new Promise((resolve) => {
    get({
      hostname: '127.0.0.1',
      servername: hostname,
      headers: { Host: hostname },
      path,
      ca,
      agent: false,
      signal: AbortSignal.timeout(5_000),
    }, (response) => {
      response.destroy()
      resolve(response.statusCode === 200 && response.headers['content-type']?.startsWith(contentType) === true)
    }).once('error', () => resolve(false))
  })
}

export async function startVerdaccio(context: OperationContext, vaultToken: string): Promise<void> {
  const [ca, config] = await Promise.all([
    readFile(join(context.rootDir, rootCaPemPath)),
    readFile(join(context.rootDir, 'infra/environment/verdaccio/config.yaml')),
  ])
  const { user } = await prepareVerdaccio(context)
  await prepareVerdaccioCredentials(context, vaultToken)
  await startComposeService(context, 'verdaccio', {
    reconcile: true,
    environment: {
      INFRA_VERDACCIO_USER: user ?? '',
      // Compose otherwise only sees the bind path when the registry config changes.
      INFRA_VERDACCIO_CONFIG_SHA256: createHash('sha256').update(config).digest('hex'),
    },
  })
  await prepareNginx(context)
  await startComposeService(context, 'nginx', { reconcile: true })

  const deadline = performance.now() + 30_000
  do {
    const [web, api] = await Promise.all([
      endpointReady(ca, '/', 'text/html'),
      endpointReady(ca, '/-/ping', 'application/json'),
    ])
    if (web && api) {
      process.stdout.write(`Verdaccio is ready at https://${hostname}/. OpenBao credentials are under infra/kv/verdaccio.\n`)
      return
    }
    await delay(2_000)
  } while (performance.now() < deadline)
  throw new Error(`Verdaccio UI or API did not become ready at https://${hostname}/ before the HTTPS readiness timeout.`)
}
