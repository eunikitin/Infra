import type { ClientContext } from '../context'
import type { Change } from '../files'
import type { Manifest } from '../manifest'
import type { Transport } from '../transport'
import process from 'node:process'
import { ClientError } from '../ClientError'
import { assignmentValue, planWrite, readText, updateAssignments } from '../files'
import { document, endpoint, readJson } from '../manifest'

function npmToken(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z\d+/=_.~-]+$/i.test(value)
}

function resolveToken(setting: string | undefined): string | undefined {
  if (!setting) {
    return undefined
  }
  const reference = /^\$\{([a-z_][a-z\d_]*)\}$/i.exec(setting)
  return reference ? process.env[reference[1]] : setting
}

async function verifyToken(transport: Transport, registry: URL, account: string, token: string): Promise<boolean> {
  const reply = await transport.send(endpoint(registry, '-/whoami'), 'Verdaccio', {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (reply.status === 401 || reply.status === 403) {
    return false
  }
  if (reply.status !== 200) {
    throw new ClientError(`Verdaccio whoami returned HTTP ${reply.status}.`)
  }
  return document(readJson(reply.body.toString('utf8'), 'Verdaccio whoami'), 'Verdaccio whoami').username === account
}

async function authorize(transport: Transport, openBao: URL, { url, account }: Manifest['verdaccio']): Promise<string> {
  const { password } = await transport.readSecret(openBao, `verdaccio/${account}`)
  if (typeof password !== 'string' || password.length === 0) {
    throw new ClientError('OpenBao returned an invalid Verdaccio credential.')
  }
  const reply = await transport.send(endpoint(url, `-/user/org.couchdb.user:${account}`), 'Verdaccio login', {
    method: 'PUT',
    body: JSON.stringify({ name: account, password }),
  })
  if (reply.status !== 200 && reply.status !== 201) {
    throw new ClientError(`Verdaccio login returned HTTP ${reply.status}.`)
  }
  const { token } = document(readJson(reply.body.toString('utf8'), 'Verdaccio login'), 'Verdaccio login')
  if (!npmToken(token) || !await verifyToken(transport, url, account, token)) {
    throw new ClientError('Verdaccio did not issue a token for the selected account.')
  }
  return token
}

export async function planVerdaccio({ manifest, npmConfig, transport }: ClientContext): Promise<Change[]> {
  const { verdaccio } = manifest
  const { url, account, scopes } = verdaccio
  const before = await readText(npmConfig)
  const tokenKey = `//${url.host}${url.pathname}:_authToken`
  const currentSetting = assignmentValue(before ?? '', tokenKey)
  const currentToken = resolveToken(currentSetting)

  function update(token: string): Change[] {
    const values = new Map(scopes.map(scope => [`${scope}:registry`, url.href]))
    values.set(tokenKey, token)
    return planWrite(npmConfig, before, updateAssignments(before ?? '', values))
  }

  if (currentSetting !== undefined && npmToken(currentToken) && await verifyToken(transport, url, account, currentToken)) {
    return update(currentSetting)
  }
  const bootstrapToken = process.env.INFRA_NPM_TOKEN
  if (npmToken(bootstrapToken) && await verifyToken(transport, url, account, bootstrapToken)) {
    return update(bootstrapToken)
  }
  return [async () => {
    const token = await authorize(transport, manifest.openBao, verdaccio)
    for (const change of update(token)) {
      await change()
    }
  }]
}
