import type { BaoContext } from '../client/bao'
import { Buffer } from 'node:buffer'
import { runBao } from '../client/bao'
import { parseBaoResponse, resultData } from '../client/resultData'
import { readSecret } from './readSecret'

const casConflict = /^Code: 400\. Errors:\r?\n\r?\n\* check-and-set parameter did not match the current version$/m
const clientRejection = /^Code: 4\d{2}\. (?:Errors|Raw Message):$/m

function confirmedCreation(stdout: string): boolean {
  try {
    return resultData(parseBaoResponse(stdout)).version === 1
  }
  catch {
    return false
  }
}

/** Create a KV v2 secret at its API path, or return the data already stored there. */
export async function createSecret(context: BaoContext, path: string, data: Record<string, unknown>): Promise<Record<string, unknown>> {
  let input: Buffer
  try {
    input = Buffer.from(JSON.stringify({
      options: { cas: 0 },
      data,
    }))
  }
  catch {
    throw new TypeError('OpenBao KV v2 secret data must be JSON serializable.')
  }
  const result = await runBao(context, ['write'], {
    args: ['--', path, '-'],
    input,
  })
    .catch(() => undefined)
    .finally(() => input.fill(0))
  if (result?.code === 0 && confirmedCreation(result.stdout)) {
    return data
  }
  // A competing write or a lost response may leave a valid secret at this path.
  if (result === undefined || result.code === null || result.code === 0 || (result.code === 2
    && (casConflict.test(result.stderr) || !clientRejection.test(result.stderr)))) {
    const existing = await readSecret(context, path)
    if (existing !== undefined) {
      return existing
    }
  }
  throw new Error(`OpenBao could not create the KV v2 secret at ${path}. Check the service, permissions and configuration.`)
}
