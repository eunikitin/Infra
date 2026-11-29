import { Buffer } from 'node:buffer'
import { request } from 'node:https'
import process from 'node:process'
import { ClientError } from './ClientError'
import { document, endpoint, readJson } from './manifest'

interface RequestOptions {
  headers?: Record<string, string>
  method?: 'GET' | 'PUT'
  body?: string
}

export function createTransport(enrolledCa: string, previousCa?: string) {
  const ca = [enrolledCa]
  const artifacts = new Map<string, Promise<Buffer>>()

  async function send(url: URL, label: string, options: RequestOptions = {}, certificates = ca) {
    try {
      return await new Promise<{ status: number, body: Buffer }>((resolve, reject) => {
        const headers = options.body === undefined ? options.headers : {
          ...options.headers,
          'Content-Type': 'application/json',
          'Content-Length': String(Buffer.byteLength(options.body)),
        }
        const req = request(url, {
          ca: certificates,
          agent: false,
          rejectUnauthorized: true,
          method: options.method ?? 'GET',
          headers,
          signal: AbortSignal.timeout(15_000),
        }, (response) => {
          const chunks: Buffer[] = []
          let length = 0
          response.on('data', (chunk: Buffer) => {
            length += chunk.length
            if (length > 16 * 1024 * 1024) {
              response.destroy(new ClientError(`${label} response is too large.`))
              return
            }
            chunks.push(chunk)
          })
          response.once('error', reject)
          response.once('end', () => resolve({ status: response.statusCode ?? 0, body: Buffer.concat(chunks, length) }))
        })
        req.once('error', reject)
        req.end(options.body)
      })
    }
    catch (error) {
      if (error instanceof ClientError) {
        throw error
      }
      throw new ClientError(`HTTPS request to ${label} failed.`)
    }
  }

  async function read(url: URL, label: string, options?: RequestOptions, certificates?: string[]): Promise<Buffer> {
    const response = await send(url, label, options, certificates)
    if (response.status !== 200 && response.status !== 201) {
      throw new ClientError(`${label} returned HTTP ${response.status}.`)
    }
    return response.body
  }

  return {
    trust(certificate: string) {
      if (!ca.includes(certificate)) {
        ca.push(certificate)
      }
    },
    artifact(url: URL, label: string): Promise<Buffer> {
      const certificates = previousCa === undefined ? ca : [...ca, previousCa]
      const pending = artifacts.get(url.href) ?? read(url, label, undefined, certificates)
      artifacts.set(url.href, pending)
      return pending
    },
    send,
    async readSecret(openBao: URL, path: string, version?: number) {
      const token = process.env.INFRA_OPENBAO_TOKEN
      if (!token || !/^[\x21-\x7e]+$/.test(token)) {
        throw new ClientError('Set INFRA_OPENBAO_TOKEN to a client-scoped OpenBao token.')
      }
      const url = endpoint(openBao, `v1/kv/data/${path}`)
      if (version !== undefined) {
        url.searchParams.set('version', String(version))
      }
      const body = await read(url, `OpenBao KV ${path}`, {
        headers: { 'X-Vault-Token': token, 'X-Vault-Namespace': 'infra' },
      })
      const envelope = document(readJson(body.toString('utf8'), 'OpenBao response'), 'OpenBao response')
      const entry = document(envelope.data, 'OpenBao KV entry')
      if (version !== undefined && document(entry.metadata, 'OpenBao KV metadata').version !== version) {
        throw new ClientError('OpenBao returned an unexpected KV version.')
      }
      return document(entry.data, 'OpenBao KV data')
    },
  }
}

export type Transport = ReturnType<typeof createTransport>
