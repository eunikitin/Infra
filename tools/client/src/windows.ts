import { Buffer } from 'node:buffer'
import { execFile } from 'node:child_process'
import { win32 } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { ClientError } from './ClientError'

type Operation = 'HostsStatus' | 'HostsPull' | 'TrustStatus' | 'TrustPull'

export function windows(operation: Operation, payload: object): Promise<boolean> {
  const systemRoot = process.env.SystemRoot
  if (!systemRoot) {
    throw new ClientError('Windows SystemRoot is unavailable.')
  }
  const directory = process.arch === 'ia32' && process.env.PROCESSOR_ARCHITEW6432 ? 'Sysnative' : 'System32'
  const powershell = win32.join(systemRoot, directory, 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const script = fileURLToPath(new URL('../bootstrap.ps1', import.meta.url))
  const env = { ...process.env }
  for (const key of Object.keys(env)) {
    if (['INFRA_OPENBAO_TOKEN', 'INFRA_NPM_TOKEN'].includes(key.toUpperCase())) {
      delete env[key]
    }
  }
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64')
  return new Promise((resolve, reject) => {
    const child = execFile(powershell, [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy', 'RemoteSigned',
      '-File', script,
      '-Operation', operation,
    ], { env, windowsHide: true }, (error, output) => {
      const result = output.trim()
      if (error || (result !== 'current' && result !== 'drift')) {
        const resource = operation.startsWith('Hosts') ? 'Windows hosts' : 'Windows and Node.js trust'
        reject(new ClientError(`Could not check or update ${resource}.`))
      }
      else {
        resolve(result === 'current')
      }
    })
    child.stdin?.on('error', () => {})
    child.stdin?.end(encoded)
  })
}
