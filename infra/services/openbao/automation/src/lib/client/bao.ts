import type { Buffer } from 'node:buffer'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import process from 'node:process'
import { Readable } from 'node:stream'
import { text } from 'node:stream/consumers'
import { pipeline } from 'node:stream/promises'
import { baoExecArgs } from '../bootstrap/baoExecArgs'
import { parseBaoResponse } from './resultData'

export interface BaoContext {
  rootDir: string
  /** Use an empty string for the root namespace. */
  namespace: string
  vaultToken?: string
}

interface BaoCommandOptions {
  args?: string[]
  input?: Buffer | string
  stdoutFileDescriptor?: number
  timeout?: number
}

type BaoOperation = 'list' | 'read' | 'read-if-present' | 'write'

export async function runBao(
  { rootDir, namespace, vaultToken }: BaoContext,
  command: string[],
  { args = [], input, stdoutFileDescriptor, timeout = 30_000 }: BaoCommandOptions = {},
): Promise<{ code: number | null, stdout: string, stderr: string }> {
  // Leave time for the CLI to report a request failure before Docker is stopped.
  const requestTimeout = Math.min(60_000, Math.max(1, timeout - 1000))
  const child = spawn('docker', [
    ...baoExecArgs(rootDir, input !== undefined, vaultToken !== undefined, requestTimeout),
    ...command,
    '-format=json',
    `-namespace=${namespace}`,
    ...args,
  ], {
    cwd: rootDir,
    env: vaultToken === undefined
      ? process.env
      : { ...process.env, BAO_TOKEN: vaultToken },
    stdio: [
      input === undefined
        ? 'ignore'
        : 'pipe',
      stdoutFileDescriptor ?? 'pipe',
      stdoutFileDescriptor === undefined
        ? 'pipe'
        : 'ignore',
    ],
    timeout,
    windowsHide: true,
  })
  const [[code], stdout, stderr, inputSent] = await Promise.all([
    once(child, 'close') as Promise<[number | null]>,
    child.stdout
      ? text(child.stdout)
      : '',
    child.stderr
      ? text(child.stderr)
      : '',
    child.stdin && input !== undefined
      ? pipeline(Readable.from([input]), child.stdin).then(() => true, () => false)
      : true,
  ])
  if (code === 0 && !inputSent) {
    throw new Error('Could not send input to OpenBao.')
  }
  return { code, stdout, stderr }
}

export async function bao(
  context: BaoContext,
  operation: BaoOperation,
  path: string,
  args: string[] = [],
  input?: Buffer | string,
  timeout?: number,
): Promise<unknown> {
  const command = operation === 'read-if-present'
    ? 'read'
    : operation
  const response = await runBao(context, [command], {
    args: ['--', path, ...args],
    input,
    timeout,
  }).catch(() => undefined)
  if (response?.code === 0) {
    // Successful writes to endpoints returning no data have empty stdout.
    if (operation === 'write' && !response.stdout.trim()) {
      return undefined
    }
    return parseBaoResponse(response.stdout)
  }
  // bao list -format=json returns an empty object and status 2 for an empty collection.
  if (response?.code === 2 && operation === 'list' && response.stdout.trim() === '{}') {
    return []
  }
  if (response?.code === 2 && operation === 'read-if-present' && !response.stdout.trim()) {
    // Match the path normalization used by bao read in its missing-data message.
    const normalizedPath = path.trim().replace(/^\/+/, '').trim().replace(/\/+$/, '')
    const missing = `No value found at ${normalizedPath}`
    const stderr = response.stderr.replace(/[\r\n]+$/, '')
    if (stderr === missing || stderr.endsWith(`\n${missing}`)) {
      return undefined
    }
  }
  const target = context.namespace
    ? `${context.namespace}/${path}`
    : path
  throw new Error(`OpenBao could not ${command} ${target}. Check the service, permissions and configuration.`)
}
