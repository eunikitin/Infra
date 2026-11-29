import type { ClientContext } from '../context'
import type { Change } from '../files'
import { Buffer } from 'node:buffer'
import { parseHostNames } from '@infra/hosts'
import { ClientError } from '../ClientError'
import { rootCertificate } from '../context'
import { planWrite, readText } from '../files'
import { windows } from '../windows'

export async function planRootCa({ manifest, transport, caPath, previousCaPath }: ClientContext): Promise<Change[]> {
  const [bytes, hash, before] = await Promise.all([
    transport.artifact(manifest.rootCa.certificate, 'root CA certificate'),
    transport.artifact(manifest.rootCa.fingerprint, 'root CA fingerprint'),
    readText(caPath),
  ])
  const fingerprint = hash.toString('ascii').trim().replaceAll(':', '').toLowerCase()
  const certificate = rootCertificate(bytes, fingerprint)
  const pem = `${certificate.toString().trimEnd()}\n`
  transport.trust(pem)
  const payload = { certificate: certificate.raw.toString('base64'), fingerprint }
  const changes: Change[] = []
  if (before !== undefined && !rootCertificate(Buffer.from(before)).raw.equals(certificate.raw)) {
    // Retain the previous anchor while the server replaces its TLS certificates.
    changes.push(...planWrite(previousCaPath, await readText(previousCaPath), before))
  }
  changes.push(...planWrite(caPath, before, pem))
  if (!await windows('TrustStatus', payload)) {
    changes.unshift(async () => {
      await windows('TrustPull', payload)
    })
  }
  return changes
}

export async function planHosts({ manifest, transport }: ClientContext): Promise<Change[]> {
  const data = await transport.artifact(manifest.hosts, 'hosts list')
  let names: string[]
  try {
    names = parseHostNames(data.toString('utf8'), 'hosts list')
  }
  catch {
    throw new ClientError('Invalid IP address or missing host name in the hosts artifact.')
  }
  const hostnames = [...new Set(names.map(name => name.toLowerCase()))]
  if (hostnames.length === 0 || hostnames.some(name => name.length > 253 || !name.endsWith('.lan')
    || name.split('.').some(label => !/^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/.test(label)))) {
    throw new ClientError('Expected a list of .lan names in the hosts artifact.')
  }
  const payload = { address: manifest.serverAddress, names: hostnames }
  return await windows('HostsStatus', payload) ? [] : [async () => {
    await windows('HostsPull', payload)
  }]
}
