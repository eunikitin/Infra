import type { Buffer } from 'node:buffer'
import type { IncomingMessage } from 'node:http'
import { readFile } from 'node:fs/promises'
import { request } from 'node:https'
import { text } from 'node:stream/consumers'

const authentikHost = 'authentik.lan'
const outpostsPath = '/api/v3/outposts/instances/'
const embeddedOutpost = 'goauthentik.io/outposts/embedded'

async function requestOutposts(ca: Buffer, token: string, path: string, body?: string): Promise<string> {
  const headers = { 'Host': authentikHost, 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' }
  const method = body === undefined
    ? 'GET'
    : 'PATCH'
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    const client = request({
      hostname: '127.0.0.1',
      port: 443,
      servername: authentikHost,
      path,
      method,
      headers,
      ca,
      rejectUnauthorized: true,
      agent: false,
      signal: AbortSignal.timeout(5_000),
    }, resolve)
    client.once('error', reject)
    client.end(body)
  }).catch(() => {
    throw new Error('Could not connect to the Authentik outposts API.')
  })
  if (response.statusCode !== 200) {
    response.destroy()
    throw new Error(`Authentik outposts API request failed (HTTP ${response.statusCode ?? 'unknown'}).`)
  }
  return text(response)
}

export async function initializeEmbeddedOutpostHost(rootCertificatePath: string, token: string): Promise<void> {
  const ca = await readFile(rootCertificatePath)
  const result = await requestOutposts(ca, token, `${outpostsPath}?managed__iexact=${encodeURIComponent(embeddedOutpost)}`)
  let outposts: { results?: { pk?: string, managed?: string, config?: Record<string, unknown> }[] }
  try {
    outposts = JSON.parse(result)
  }
  catch {
    throw new Error('Authentik returned an invalid outpost list.')
  }
  const outpost = outposts?.results?.[0]
  if (outposts?.results?.length !== 1 || outpost?.managed !== embeddedOutpost
    || !outpost.pk || !outpost.config || typeof outpost.config !== 'object' || Array.isArray(outpost.config)) {
    throw new Error('Could not identify the Authentik embedded outpost and its configuration.')
  }
  if (outpost.config.authentik_host) {
    return
  }

  const config = { ...outpost.config, authentik_host: `https://${authentikHost}` }
  await requestOutposts(ca, token, `${outpostsPath}${encodeURIComponent(outpost.pk)}/`, JSON.stringify({ config }))
}
