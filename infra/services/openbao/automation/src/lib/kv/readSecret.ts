import type { BaoContext } from '../client/bao'
import { bao } from '../client/bao'
import { isRecord, resultData } from '../client/resultData'

/** Read a KV v2 secret at its API path, including the mount and data segment. */
export async function readSecret(context: BaoContext, path: string): Promise<Record<string, unknown> | undefined> {
  const result = await bao(context, 'read-if-present', path)
  if (result === undefined) {
    return undefined
  }
  const { data } = resultData(result)
  if (!isRecord(data)) {
    throw new Error(`OpenBao did not return KV v2 secret data at ${path}.`)
  }
  return data
}
