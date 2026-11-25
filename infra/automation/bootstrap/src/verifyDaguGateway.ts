import type { Buffer } from 'node:buffer'
import { readFile } from 'node:fs/promises'
import { get } from 'node:https'
import { setTimeout as delay } from 'node:timers/promises'

const daguUrl = new URL('https://dagu.lan')
const authentikOrigin = 'https://authentik.lan'

async function readRedirect(ca: Buffer, path: string): Promise<URL | undefined> {
  const location = await new Promise<string | undefined>((resolve, reject) => {
    get({
      hostname: '127.0.0.1',
      port: 443,
      servername: daguUrl.hostname,
      path,
      headers: { Host: daguUrl.hostname },
      ca,
      rejectUnauthorized: true,
      agent: false,
      signal: AbortSignal.timeout(5_000),
    }, (response) => {
      response.destroy()
      resolve(response.statusCode === 302
        ? response.headers.location
        : undefined)
    }).once('error', reject)
  })
  return location
    ? new URL(location, daguUrl)
    : undefined
}

export async function verifyDaguGateway(rootCertificatePath: string): Promise<void> {
  const ca = await readFile(rootCertificatePath)
  const deadline = performance.now() + 60_000
  do {
    const start = await readRedirect(ca, '/').catch(() => undefined)
    if (start?.origin === daguUrl.origin && start.pathname === '/outpost.goauthentik.io/start') {
      const login = await readRedirect(ca, start.pathname + start.search).catch(() => undefined)
      if (login?.origin === authentikOrigin && login.pathname === '/application/o/authorize/') {
        return
      }
    }
    await delay(2_000)
  } while (performance.now() < deadline)
  throw new Error('The Dagu gateway did not redirect to Authentik sign-in before the readiness timeout.')
}
