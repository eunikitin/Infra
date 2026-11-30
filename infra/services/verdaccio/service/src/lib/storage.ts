import type { OperationContext } from '@infra/core'
import type { Stats } from 'node:fs'
import { join } from 'node:path'

export function storagePath(context: OperationContext): string {
  return join(context.paths.data, 'verdaccio', 'storage')
}

export function storageOwner({ uid, gid }: Stats): { uid: number, gid: number } {
  if (uid === 0) {
    return { uid: 10001, gid: 65533 }
  }
  return { uid, gid }
}
