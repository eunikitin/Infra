import type { Buffer } from 'node:buffer'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { join } from 'node:path'
import process from 'node:process'
import { Readable } from 'node:stream'
import { text } from 'node:stream/consumers'
import { pipeline } from 'node:stream/promises'

export interface BaoContext {
  rootDir: string
  vaultToken: string
}

type BaoOperation = 'list' | 'read' | 'read-if-present' | 'write'

export async function bao(
  context: BaoContext,
  operation: BaoOperation,
  path: string,
  args: string[] = [],
  input?: Buffer,
): Promise<unknown> {
  const command = operation === 'read-if-present'
    ? 'read'
    : operation
  try {
    const child = spawn('docker', [
      'compose',
      '-f',
      join(context.rootDir, 'infra/compose/compose.yaml'),
      'exec',
      '--no-tty',
      `--interactive=${input !== undefined}`,
      '--env',
      'BAO_ADDR=http://127.0.0.1:8200',
      '--env',
      'BAO_MAX_RETRIES=0',
      '--env',
      'BAO_TOKEN',
      'openbao',
      'bao',
      command,
      '-format=json',
      '-namespace=infra',
      path,
      ...args,
    ], {
      cwd: context.rootDir,
      env: { ...process.env, BAO_TOKEN: context.vaultToken },
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 30_000,
      windowsHide: true,
    })
    const [[code], stdout, stderr] = await Promise.all([
      once(child, 'close'),
      text(child.stdout),
      text(child.stderr),
      pipeline(Readable.from(input
        ? [input]
        : []), child.stdin),
    ])
    // bao list -format=json returns an empty object and status 2 for an empty collection.
    if (operation === 'list' && code === 2 && stdout.trim() === '{}') {
      return []
    }
    if (operation === 'read-if-present' && code === 2 && stderr.trimEnd().split(/\r?\n/).at(-1) === `No value found at ${path}`) {
      return undefined
    }
    if (code === 0) {
      return JSON.parse(stdout)
    }
  }
  catch {
    // Unfiltered command errors and server responses can contain secret material.
  }
  throw new Error(`OpenBao could not ${command} infra/${path}. Check the service, permissions and configuration.`)
}
