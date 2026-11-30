import type { ConfigurationChangeReaction, OperationContext } from '@infra/core'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import process from 'node:process'
import { promisify } from 'node:util'

const executeFile = promisify(execFile)

export type ConfigurationChange
  = | { readonly type: 'added', readonly after: string }
    | { readonly type: 'modified' | 'unchanged', readonly before: string, readonly after: string }

export interface VerdaccioConfigurationChangeReaction extends ConfigurationChangeReaction {
  type: 'none' | 'reconcile'
  requiresConfirmation: false
}

function configurationPath(context: OperationContext): string {
  return join(context.paths.environment, 'verdaccio', 'config.yaml')
}

export async function compareConfiguration(
  context: OperationContext,
  files: ReadonlyMap<string, string>,
): Promise<ConfigurationChange> {
  const after = files.get('config.yaml')
  if (after === undefined) {
    throw new Error('Expected generated Verdaccio config.yaml.')
  }

  try {
    const before = await readFile(configurationPath(context), { encoding: 'utf8', signal: context.signal })
    const type = before === after
      ? 'unchanged'
      : 'modified'
    return { type, before, after }
  }
  catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return { type: 'added', after }
    }
    throw error
  }
}

export async function getConfigurationChangeReaction(
  context: OperationContext,
  { changes }: { readonly changes: ConfigurationChange },
): Promise<VerdaccioConfigurationChangeReaction> {
  const configPath = configurationPath(context)
  const config = changes.after
  const configHash = createHash('sha256').update(config).digest('hex')
  const compose = [
    'compose',
    '--profile',
    'verdaccio',
    '-f',
    join(context.paths.root, 'infra/compose/compose.yaml'),
  ]
  const options = {
    cwd: context.paths.root,
    signal: context.signal,
    windowsHide: true,
    env: {
      ...process.env,
      COMPOSE_REMOVE_ORPHANS: 'false',
      INFRA_VERDACCIO_CONFIG_SHA256: configHash,
    },
  }

  const [{ stdout: hashes }, { stdout: containers }] = await Promise.all([
    executeFile('docker', [...compose, 'config', '--hash=verdaccio'], options),
    executeFile('docker', [
      ...compose,
      'ps',
      '--all',
      '--quiet',
      'verdaccio',
    ], options),
  ])
  const composeHash = /^verdaccio\s+([a-f0-9]{64})$/u.exec(hashes.trim())?.[1]
  if (!composeHash) {
    throw new Error('Could not determine the Verdaccio Compose configuration hash.')
  }

  const containerIds = containers.trim().split(/\s+/u).filter(Boolean)
  if (containerIds.length > 0) {
    const format = '{{index .Config.Labels "infra.verdaccio.config-sha256"}}|{{index .Config.Labels "com.docker.compose.config-hash"}}|{{.State.Status}}'
    const { stdout } = await executeFile('docker', [
      'inspect',
      '--type',
      'container',
      '--format',
      format,
      ...containerIds,
    ], options)
    const expected = `${configHash}|${composeHash}|running`
    if (stdout.trim().split(/\r?\n/u).every(line => line === expected)) {
      return {
        type: 'none',
        requiresConfirmation: false,
        backup: { type: 'none' },
        apply: async () => {},
      }
    }
  }

  return {
    type: 'reconcile',
    reason: 'Verdaccio is not running with the desired configuration.',
    requiresConfirmation: false,
    backup: { type: 'none' },
    apply: async () => {
      const published = await readFile(configPath, { encoding: 'utf8', signal: context.signal })
      if (published !== config) {
        throw new Error('Published Verdaccio config.yaml does not match the prepared configuration.')
      }
      await executeFile('docker', [
        ...compose,
        'up',
        '--no-deps',
        '--wait',
        'verdaccio',
      ], options)
    },
  }
}
