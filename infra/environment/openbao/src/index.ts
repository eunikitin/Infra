import type { OpenTofuStack } from '@infra/opentofu'
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { isIP } from 'node:net'
import { isAbsolute, join } from 'node:path'
import process from 'node:process'
import { promisify } from 'node:util'
import baseStack from '../stacks/base/stack.json' with { type: 'json' }
import pkiStack from '../stacks/pki/stack.json' with { type: 'json' }

export { createAuthentikCredentials, readAuthentikCredentials } from './authentikCredentials'
export { bootstrapPkiCertificates } from './bootstrapPkiCertificates'
export { recoveryRootPath } from './rootCaFiles'

export const openBaoBaseStack: OpenTofuStack = baseStack
export const openBaoPkiStack: OpenTofuStack = pkiStack

const executeFile = promisify(execFile)

export async function readNginxDnsNames(rootDir: string): Promise<string[]> {
  const contents = await readFile(join(rootDir, 'infra/hosts.example'), 'utf8')
  const dnsNames: string[] = []
  for (const [index, rawLine] of contents.split(/\r?\n/).entries()) {
    const line = rawLine.split('#', 1)[0].trim()
    if (!line) {
      continue
    }
    const [address, ...aliases] = line.split(/\s+/)
    if (!isIP(address) || !aliases.length) {
      throw new Error(`Expected an IP address and service names at infra/hosts.example:${index + 1}.`)
    }
    dnsNames.push(...aliases)
  }
  return Array.from(new Set(dnsNames)).sort()
}

export async function assertOpenBaoNamespaceAbsent(rootDir: string, vaultToken: string): Promise<void> {
  if (!isAbsolute(rootDir)) {
    throw new Error('The OpenBao base stack requires an absolute rootDir.')
  }
  try {
    await executeFile('docker', [
      'compose',
      '-f',
      join(rootDir, 'infra/compose/compose.yaml'),
      'exec',
      '--no-tty',
      '--interactive=false',
      '--env',
      'BAO_ADDR=http://127.0.0.1:8200',
      '--env',
      'BAO_TOKEN',
      '--env',
      'BAO_MAX_RETRIES=0',
      'openbao',
      'bao',
      'read',
      '-format=json',
      'sys/namespaces/infra',
    ], {
      cwd: rootDir,
      env: { ...process.env, BAO_TOKEN: vaultToken },
      timeout: 10_000,
      windowsHide: true,
    })
  }
  catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 2
      && 'stderr' in error && typeof error.stderr === 'string'
      && error.stderr.trim() === 'No value found at sys/namespaces/infra') {
      return
    }
    throw new Error('Could not check the existing OpenBao namespace infra. Verify connectivity and read access to sys/namespaces/infra.')
  }
  throw new Error('OpenBao namespace infra already exists, but its OpenTofu state is empty. Restore the state or import the existing resources before applying the stack.')
}
