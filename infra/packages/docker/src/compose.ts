import type { DockerOptions } from './docker'
import { runDocker } from './docker'

export interface ComposeOptions extends DockerOptions {
  readonly composeFile: string
  readonly profile?: string
}

export function runCompose(args: readonly string[], options: ComposeOptions): Promise<string> {
  const { composeFile, profile } = options
  const profileArgs = profile === undefined
    ? []
    : ['--profile', profile]
  return runDocker([
    'compose',
    ...profileArgs,
    '-f',
    composeFile,
    ...args,
  ], options)
}

export async function getComposeContainers(service: string, options: ComposeOptions): Promise<readonly string[]> {
  const containers = await runCompose([
    'ps',
    '--all',
    '--quiet',
    service,
  ], options)
  return containers.trim().split(/\s+/u).filter(Boolean)
}

export async function getComposeConfigHash(service: string, options: ComposeOptions): Promise<string> {
  const hashes = await runCompose(['config', `--hash=${service}`], options)
  const match = /^(\S+)\s+([a-f0-9]{64})$/u.exec(hashes.trim())
  if (!match || match[1] !== service) {
    throw new Error(`Could not determine the Compose configuration hash for ${service}.`)
  }
  return match[2]
}
