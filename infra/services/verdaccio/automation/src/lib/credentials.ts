import type { OperationContext } from '@infra/core'
import { execFile } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { chown, link, readdir, stat, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import process from 'node:process'
import { createSecret, readSecret } from '@infra/service-openbao'

export const verdaccioDataDir = 'data/verdaccio'
export const verdaccioStorageDir = `${verdaccioDataDir}/storage`

const accounts = ['infra-reader', 'infra-publisher']
const httpdImage = 'docker.io/library/httpd:2.4.71-alpine@sha256:32bd0639bcc4917ef1fd9363a1d9dd2dd9c498565118b062a10d51e43a5c3a24'

function hashPassword(username: string, password: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const failure = new Error(`Could not generate a Verdaccio htpasswd entry for ${username}.`)
    const child = execFile('docker', [
      'run',
      '--rm',
      '--interactive',
      '--network',
      'none',
      '--entrypoint',
      'htpasswd',
      httpdImage,
      '-nBi',
      '-C',
      '10',
      username,
    ], { timeout: 120_000, windowsHide: true }, (error, stdout) => {
      const entry = stdout.trim()
      if (error || !entry.startsWith(`${username}:$2y$10$`)) {
        reject(failure)
        return
      }
      resolve(entry)
    })
    child.stdin?.once('error', () => reject(failure))
    child.stdin?.end(`${password}\n`)
  })
}

export async function prepareVerdaccioCredentials({ rootDir }: OperationContext, vaultToken: string): Promise<void> {
  const vault = { rootDir, namespace: 'infra', vaultToken }
  const storage = join(rootDir, verdaccioStorageDir)
  const authFile = join(rootDir, verdaccioDataDir, 'htpasswd')
  const existing = await stat(authFile).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') {
      throw error
    }
    return undefined
  })
  if (existing && (!existing.isFile() || existing.size === 0)) {
    throw new Error('The Verdaccio htpasswd file is invalid. Restore the existing credentials before bootstrap.')
  }
  const initialized = existing !== undefined || (await readdir(storage)).length > 0
  const credentials = await Promise.all(accounts.map(async (username) => {
    const path = `kv/data/verdaccio/${username}`
    const current = await readSecret(vault, path)
    if (!current && initialized) {
      throw new Error(`Verdaccio data exists. Restore the credential at infra/kv/verdaccio/${username} in OpenBao.`)
    }
    const { password } = current ?? await createSecret(vault, path, {
      password: randomBytes(32).toString('hex'),
    })
    if (typeof password !== 'string' || !/^[\da-f]{64}$/i.test(password)) {
      throw new Error(`Invalid Verdaccio password at infra/kv/verdaccio/${username} in OpenBao.`)
    }
    return { username, password }
  }))
  if (existing) {
    return
  }

  const entries = await Promise.all(credentials.map(({ username, password }) => hashPassword(username, password)))
  const temporary = `${authFile}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, `${entries.join('\n')}\n`, { flag: 'wx', mode: 0o600, flush: true })
    if (process.getuid?.() === 0) {
      const { uid, gid } = await stat(storage)
      await chown(temporary, uid, gid)
    }
    // Publish both entries together without replacing a competing bootstrap's file.
    await link(temporary, authFile).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') {
        throw error
      }
    })
  }
  finally {
    await unlink(temporary).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') {
        throw error
      }
    })
  }
}
