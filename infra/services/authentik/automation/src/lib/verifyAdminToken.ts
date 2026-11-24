import type { Buffer } from 'node:buffer'
import type { IncomingMessage } from 'node:http'
import { readFile } from 'node:fs/promises'
import { get } from 'node:https'
import { join } from 'node:path'
import { text } from 'node:stream/consumers'
import { setTimeout as delay } from 'node:timers/promises'

const authentikHost = 'authentik.lan'

async function getCurrentUser(ca: Buffer, token: string): Promise<{ status?: number, body?: string }> {
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    get({
      hostname: '127.0.0.1',
      port: 443,
      servername: authentikHost,
      path: '/api/v3/core/users/me/',
      headers: { Host: authentikHost, Authorization: `Bearer ${token}` },
      ca,
      rejectUnauthorized: true,
      agent: false,
      signal: AbortSignal.timeout(5_000),
    }, resolve).once('error', reject)
  })
  const status = response.statusCode
  if (status !== 200) {
    response.destroy()
    return { status }
  }
  return { status, body: await text(response) }
}

export async function verifyAdminToken(rootDir: string, token: string): Promise<void> {
  const ca = await readFile(join(rootDir, 'data/pki/trust/root_ca.crt'))
  const deadline = performance.now() + 60_000
  let status: number | undefined
  do {
    // Connection errors can contain request details. Only report the HTTP status.
    const response = await getCurrentUser(ca, token).catch(() => undefined)
    status = response?.status
    if (response?.body !== undefined) {
      let body: { user?: { username?: string, is_active?: boolean, is_superuser?: boolean } } | null
      try {
        body = JSON.parse(response.body)
      }
      catch {
        throw new Error('Authentik returned an invalid API response.')
      }
      const user = body?.user
      if (user?.username !== 'akadmin' || user.is_active !== true || user.is_superuser !== true) {
        throw new Error('The Authentik API token does not belong to the active akadmin administrator.')
      }
      return
    }
    await delay(2_000)
  } while (performance.now() < deadline)

  const detail = status === undefined
    ? ''
    : ` (HTTP ${status})`
  throw new Error(`Could not verify the Authentik administrator token before the API readiness timeout${detail}.`)
}
