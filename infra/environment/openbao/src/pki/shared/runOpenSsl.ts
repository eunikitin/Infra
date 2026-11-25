import type { Buffer } from 'node:buffer'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { Readable } from 'node:stream'
import { buffer } from 'node:stream/consumers'
import { pipeline } from 'node:stream/promises'

const image = 'alpine/openssl:3.5.9@sha256:9698e7956c08e713265da24c4587205beba3eaa6af2b319d73575d30a6ff033e'

export async function runLocalOpenSsl(rootDir: string, args: string[], input?: Buffer): Promise<Buffer> {
  try {
    const child = spawn('docker', [
      'run',
      '--rm',
      `--interactive=${input !== undefined}`,
      '--network',
      'none',
      '--read-only',
      '--log-driver',
      'none',
      '--pull=missing',
      '--entrypoint',
      'openssl',
      image,
      ...args,
    ], {
      cwd: rootDir,
      windowsHide: true,
      timeout: 60_000,
      stdio: ['pipe', 'pipe', 'ignore'],
    })
    const [[code], output] = await Promise.all([
      once(child, 'close'),
      buffer(child.stdout),
      pipeline(Readable.from(input
        ? [input]
        : []), child.stdin),
    ])
    if (code === 0) {
      return output
    }
    output.fill(0)
  }
  catch {
    // Command errors can contain submitted or generated key material.
  }
  throw new Error('Could not complete the local Docker OpenSSL operation.')
}
