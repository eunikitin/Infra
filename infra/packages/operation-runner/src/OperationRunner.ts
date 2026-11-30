import type { ServiceOperation, ServiceOperationResult } from '@infra/core'
import type { LoadedPackage } from './servicePackages'
import { glob } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'
import { ServiceOperationStatus } from '@infra/core'
import { loadService } from './loadService'
import { packageLabel, validateServiceNames } from './servicePackages'

export interface OperationRunnerSettings {
  rootDir: string
  /** Glob matching service automation package directories, relative to rootDir. */
  servicesGlob: string
}

function errorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : String(error)
}

export class OperationRunner {
  private readonly context: Parameters<ServiceOperation>[0]
  private readonly servicesGlob: string

  constructor(settings: OperationRunnerSettings) {
    if (!isAbsolute(settings.rootDir)) {
      throw new Error('OperationRunner rootDir must be an absolute path.')
    }
    if (settings.servicesGlob.trim().length === 0 || isAbsolute(settings.servicesGlob)) {
      throw new Error('OperationRunner servicesGlob must be a nonempty relative glob.')
    }

    this.context = Object.freeze({
      rootDir: resolve(settings.rootDir),
    })

    this.servicesGlob = settings.servicesGlob
  }

  async execute(
    operationName: string,
    services?: string[],
  ): Promise<ServiceOperationResult<unknown>[]> {
    if (operationName.trim().length === 0) {
      throw new Error('Operation name must not be empty.')
    }

    if (services?.length === 0) {
      return []
    }

    const requested = services === undefined
      ? undefined
      : new Set(services)
    const packages = await this.loadPackages()
    validateServiceNames(packages, requested, this.context.rootDir)

    const results: ServiceOperationResult<unknown>[] = []
    for (const entry of packages) {
      const service = entry.service
      if (requested && (!service || !requested.has(service.name))) {
        continue
      }

      if (!service) {
        results.push({
          service: packageLabel(this.context.rootDir, entry.packageDir),
          status: ServiceOperationStatus.Failed,
          error: entry.error,
        })
        continue
      }

      const operation = Object.hasOwn(service.operations, operationName)
        ? service.operations[operationName]
        : undefined
      if (operation === undefined) {
        results.push({ service: service.name, status: ServiceOperationStatus.Unsupported })
        continue
      }

      try {
        const result = await operation(this.context)
        results.push({ service: service.name, status: ServiceOperationStatus.Success, result })
      }
      catch (error) {
        results.push({
          service: service.name,
          status: ServiceOperationStatus.Failed,
          error: errorMessage(error),
        })
      }
    }

    return results
  }

  private async loadPackages(): Promise<LoadedPackage[]> {
    const directories = new Set<string>()
    for await (const directory of glob(this.servicesGlob, { cwd: this.context.rootDir })) {
      directories.add(resolve(this.context.rootDir, directory))
    }
    if (directories.size === 0) {
      throw new Error(`No service packages matched "${this.servicesGlob}" in ${this.context.rootDir}.`)
    }

    const packages: LoadedPackage[] = []
    for (const packageDir of [...directories].sort()) {
      try {
        packages.push({ packageDir, service: await loadService(packageDir) })
      }
      catch (error) {
        packages.push({
          packageDir,
          error: errorMessage(error),
        })
      }
    }
    return packages
  }
}
