import type { InfraService } from '@infra/core'
import { relative } from 'node:path'

export type LoadedPackage = { packageDir: string, service: InfraService, error?: never }
  | { packageDir: string, service?: never, error: string }

export function validateServiceNames(
  packages: readonly LoadedPackage[],
  requested: ReadonlySet<string> | undefined,
  rootDir: string,
): void {
  const knownServices = new Map<string, string>()

  for (const entry of packages) {
    if (!entry.service) {
      continue
    }
    const previousDir = knownServices.get(entry.service.name)
    if (previousDir !== undefined) {
      throw new Error(
        `Duplicate service name "${entry.service.name}" in ${previousDir} and ${entry.packageDir}.`,
      )
    }
    knownServices.set(entry.service.name, entry.packageDir)
  }

  if (!requested) {
    return
  }

  const unknownServices = [...requested].filter(name => !knownServices.has(name))
  if (unknownServices.length > 0) {
    const failures = packages
      .filter(entry => entry.error !== undefined)
      .map(entry => `${packageLabel(rootDir, entry.packageDir)}: ${entry.error}`)
    const details = failures.length > 0
      ? ` Failed to load packages: ${failures.join('; ')}`
      : ''
    throw new Error(`Unknown services: ${unknownServices.join(', ')}.${details}`)
  }
}

export function packageLabel(rootDir: string, packageDir: string): string {
  return relative(rootDir, packageDir).replaceAll('\\', '/')
}
