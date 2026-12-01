import { getLockPath } from './paths'

export function getOperationLockPath(rootPath: string): string {
  return getLockPath(rootPath, 'operation')
}
