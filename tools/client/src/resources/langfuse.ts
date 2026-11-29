import type { ClientContext } from '../context'
import type { Change } from '../files'
import { join } from 'node:path'
import { ClientError } from '../ClientError'
import { planWrite, readText } from '../files'

export async function planLangfuse({ manifest, directory, transport }: ClientContext): Promise<Change[] | null> {
  const configuration = manifest.langfuse
  if (configuration === undefined) {
    return null
  }
  const { url, project, credentialVersion } = configuration
  const keys = await transport.readSecret(manifest.openBao, `langfuse/projects/${project}`, credentialVersion)
  const { public_key: publicKey, secret_key: secretKey } = keys
  if (typeof publicKey !== 'string' || !/^pk-lf-[a-z\d_-]+$/i.test(publicKey)
    || typeof secretKey !== 'string' || !/^sk-lf-[a-z\d_-]+$/i.test(secretKey)) {
    throw new ClientError('OpenBao returned invalid Langfuse ingestion keys.')
  }
  const path = join(directory, 'langfuse', `${project}.env`)
  return planWrite(path, await readText(path), [
    `LANGFUSE_BASE_URL="${url.href.replace(/\/$/, '')}"`,
    `LANGFUSE_PUBLIC_KEY=${publicKey}`,
    `LANGFUSE_SECRET_KEY=${secretKey}`,
    '',
  ].join('\n'))
}
