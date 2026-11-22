import type { BootstrapOperation } from '@infra/core'
import { execFile } from 'node:child_process'
import { isAbsolute, join } from 'node:path'
import process from 'node:process'
import { promisify } from 'node:util'

const executeFile = promisify(execFile)

export interface TofuStateBootstrapResult {
  service: 'tofu-state-postgres'
  status: 'ready'
}

export const bootstrap: BootstrapOperation<TofuStateBootstrapResult> = async (context) => {
  if (!isAbsolute(context.rootDir)) {
    throw new Error('tofu-state bootstrap requires an absolute rootDir.')
  }

  const serviceDirectory = join(context.rootDir, 'infra/services/tofu-state')
  const envPath = join(context.rootDir, 'secrets/tofu-state/.env')
  const composePath = join(context.rootDir, 'infra/compose/compose.tofu-state.yaml')
  const options = {
    cwd: context.rootDir,
    shell: false,
    windowsHide: true,
  }

  let failureMessage = 'Could not prepare tofu-state directories and credentials; ensure pwsh is available and the existing credentials file is valid'
  try {
    await executeFile('pwsh', [
      '-NoProfile',
      '-NonInteractive',
      '-File',
      join(serviceDirectory, 'prepare.ps1'),
    ], options)

    // prepare.ps1 creates an empty placeholder on first use and exits successfully.
    failureMessage = 'Could not validate tofu-state credentials; fill POSTGRES_PASSWORD manually in secrets/tofu-state/.env'
    await executeFile('pwsh', [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      [
        "$ErrorActionPreference = 'Stop'",
        '. $env:INFRA_TOFU_STATE_CREDENTIALS_SCRIPT',
        '$null = Read-TofuStatePassword -Path $env:INFRA_TOFU_STATE_ENV_PATH',
      ].join('; '),
    ], {
      ...options,
      env: {
        ...process.env,
        INFRA_TOFU_STATE_CREDENTIALS_SCRIPT: join(serviceDirectory, 'credentials.ps1'),
        INFRA_TOFU_STATE_ENV_PATH: envPath,
      },
    })

    failureMessage = 'Could not start tofu-state-postgres and wait for its health check; ensure Docker Compose is available'
    await executeFile('docker', [
      'compose',
      '-f',
      composePath,
      'up',
      '-d',
      '--wait',
      'tofu-state-postgres',
    ], options)
  }
  catch (error) {
    const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined
    const codeMessage = typeof code === 'number' || (typeof code === 'string' && /^[A-Z][A-Z0-9_]*$/.test(code))
      ? ` (${code})`
      : ''

    // Child-process errors include captured output, which may contain secrets.
    throw new Error(`${failureMessage}${codeMessage}.`)
  }

  return { service: 'tofu-state-postgres', status: 'ready' }
}
