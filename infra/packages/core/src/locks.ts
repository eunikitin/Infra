import { getLockPath } from './paths'

export function getOperationLockPath(clusterRootPath: string): string {
  return getLockPath(clusterRootPath, 'operation')
}
