import type { OpenTofuStack } from '@infra/opentofu'
import { execFile } from 'node:child_process'
import { isAbsolute, join } from 'node:path'
import process from 'node:process'
import { promisify } from 'node:util'

export const openBaoBaseStack: OpenTofuStack = {
  configDir: 'infra/environment/openbao/stacks/base',
  dataDir: 'data/iac/openbao/base-encrypted',
  networks: ['openbao-web'],
}

const executeFile = promisify(execFile)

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
