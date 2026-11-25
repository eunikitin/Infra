import { isAbsolute } from 'node:path'
import { bao } from '@infra/service-openbao'

export async function assertOpenBaoNamespaceAbsent(rootDir: string, vaultToken: string): Promise<void> {
  if (!isAbsolute(rootDir)) {
    throw new Error('The OpenBao base stack requires an absolute rootDir.')
  }

  const context = { rootDir, vaultToken, namespace: '' }
  const existing = await bao(context, 'read-if-present', 'sys/namespaces/infra', [], undefined, 10_000).catch(() => {
    throw new Error('Could not check the existing OpenBao namespace infra. Verify connectivity and read access to sys/namespaces/infra.')
  })
  if (existing !== undefined) {
    throw new Error('OpenBao namespace infra already exists, but its OpenTofu state is empty. Restore the state or import the existing resources before applying the stack.')
  }
}
