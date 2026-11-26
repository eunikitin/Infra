import type { SpawnOptions } from 'node:child_process'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { access, mkdir, mkdtemp, rm, rmdir } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import process from 'node:process'
import { promisify } from 'node:util'
import { stateListFailure } from './stateListFailure'

export interface OpenTofuStack {
  configDir: string
  dataDir: string
  networks: readonly string[]
  runner?: {
    image: string
    buildContext: string
  }
}

export interface OpenTofuStateOptions {
  rootDir: string
  postgresPassword: string
  stateEncryptionPassphrase: string
}

export type OpenTofuStateEncryptionResult = 'verified' | 'empty'

type OpenTofuCommand = 'init' | 'plan' | 'apply' | 'state' | 'output'

interface OpenTofuRun {
  command: OpenTofuCommand
  args: readonly string[]
  providerEnv?: Record<string, string>
  planDirectory?: string
}

const executeFile = promisify(execFile)
const openTofuImage = 'ghcr.io/opentofu/opentofu:1.13.9@sha256:f5aef7f2632b490e3c289a239d7974497d0583f3df6bfa35e8eb31a367ee5ec0'
const planName = 'stack.tfplan'
const containerPlanPath = `/plan/${planName}`

function stackPath(rootDir: string, path: string): string {
  if (!isAbsolute(rootDir)) {
    throw new Error('OpenTofu requires an absolute rootDir.')
  }
  const result = join(rootDir, path)
  const fromRoot = relative(rootDir, result)
  if (isAbsolute(path) || !fromRoot || fromRoot === '..' || fromRoot.startsWith(`..${sep}`) || isAbsolute(fromRoot)) {
    throw new Error('OpenTofu stack paths must be relative directories inside the Infra root.')
  }
  return result
}

function makeInvocation(stack: OpenTofuStack, options: OpenTofuStateOptions, run: OpenTofuRun): { args: string[], options: SpawnOptions } {
  const { rootDir, postgresPassword, stateEncryptionPassphrase } = options
  const { command, args, planDirectory, providerEnv } = run
  const stackDirectory = stackPath(rootDir, stack.configDir)
  const dataDirectory = join(stackPath(rootDir, stack.dataDir), '.terraform')
  const project = process.env.COMPOSE_PROJECT_NAME || 'infra'
  const environment: Record<string, string> = {
    ...providerEnv,
    PGHOST: 'opentofu-state-postgres',
    PGUSER: 'opentofu',
    PGDATABASE: 'opentofu',
    PGPASSWORD: postgresPassword,
    PGSSLMODE: 'disable',
    TF_DATA_DIR: '/runtime',
    TF_INPUT: '0',
    TF_WORKSPACE: 'default',
    TF_VAR_OPENTOFU_STATE_ENCRYPTION_PASSPHRASE: stateEncryptionPassphrase,
  }
  const dockerArguments = [
    'run',
    '--rm',
    '--read-only',
    '--tmpfs',
    '/tmp',
    '--network',
    `${project}_opentofu-state`,
    '--workdir',
    '/workspace',
    '--volume',
    `${stackDirectory}:/workspace:ro`,
  ]

  if (command === 'state' || command === 'output') {
    dockerArguments.push('--volume', `${dataDirectory}:/runtime:ro`)
    Object.assign(environment, {
      PG_SKIP_SCHEMA_CREATION: 'true',
      PG_SKIP_TABLE_CREATION: 'true',
      PG_SKIP_INDEX_CREATION: 'true',
      PGOPTIONS: '-c default_transaction_read_only=on',
    })
  }
  else {
    dockerArguments.push('--volume', `${dataDirectory}:/runtime`)
    const networks = command === 'init'
      ? ['name=bridge,gw-priority=1']
      : stack.networks.map(network => `${project}_${network}`)
    for (const network of networks) {
      dockerArguments.push('--network', network)
    }
  }

  if (planDirectory) {
    const mountMode = command === 'apply'
      ? ':ro'
      : ''
    dockerArguments.push('--volume', `${planDirectory}:/plan${mountMode}`)
  }

  for (const name of Object.keys(environment)) {
    if (!/^[A-Z_]\w*$/i.test(name)) {
      throw new Error('OpenTofu provider environment contains an invalid variable name.')
    }
    dockerArguments.push('--env', name)
  }

  return {
    args: [
      ...dockerArguments,
      stack.runner?.image ?? openTofuImage,
      command,
      ...args,
    ],
    options: {
      cwd: rootDir,
      env: {
        ...process.env,
        ...environment,
      },
      windowsHide: true,
    },
  }
}

async function runOpenTofu(stack: OpenTofuStack, options: OpenTofuStateOptions, run: OpenTofuRun): Promise<number> {
  const invocation = makeInvocation(stack, options, run)
  const child = spawn('docker', invocation.args, {
    ...invocation.options,
    stdio: ['ignore', 'inherit', 'inherit'],
  })
  const [code] = await once(child, 'close')
  if (typeof code !== 'number') {
    throw new TypeError(`OpenTofu ${run.command} was interrupted for ${stack.configDir}.`)
  }
  return code
}

async function initializedRuntime(stack: OpenTofuStack, rootDir: string): Promise<string> {
  const dataDir = stackPath(rootDir, stack.dataDir)
  try {
    await access(join(dataDir, '.terraform', 'terraform.tfstate'))
  }
  catch {
    throw new Error(`The OpenTofu stack must already be initialized in ${stack.dataDir}.`)
  }
  return dataDir
}

export async function initializeStack(stack: OpenTofuStack, options: OpenTofuStateOptions): Promise<void> {
  const stackDirectory = stackPath(options.rootDir, stack.configDir)
  const dataDirectory = stackPath(options.rootDir, stack.dataDir)
  await access(join(stackDirectory, '.terraform.lock.hcl'))
  await mkdir(join(dataDirectory, '.terraform'), { recursive: true })
  if (stack.runner !== undefined) {
    await executeFile('docker', [
      'build',
      '--tag',
      stack.runner.image,
      stackPath(options.rootDir, stack.runner.buildContext),
    ], {
      cwd: options.rootDir,
      windowsHide: true,
    })
  }
  const code = await runOpenTofu(stack, options, {
    command: 'init',
    args: ['-input=false', '-lockfile=readonly'],
  })
  if (code !== 0) {
    throw new Error(`OpenTofu init failed for ${stack.configDir} (${code}).`)
  }
}

async function readStackResourceList(
  stack: OpenTofuStack,
  options: OpenTofuStateOptions,
): Promise<string | undefined> {
  await initializedRuntime(stack, options.rootDir)
  const invocation = makeInvocation(stack, options, {
    command: 'state',
    args: ['list', '-json'],
  })
  try {
    const { stdout } = await executeFile('docker', invocation.args, invocation.options)
    return stdout
  }
  catch (error) {
    if (error instanceof Error && 'stdout' in error && typeof error.stdout === 'string') {
      const result = stateListFailure(error.stdout)
      if (result === 'empty') {
        return undefined
      }
      if (result === 'decryption-failed') {
        throw new Error(`OpenTofu could not decrypt the stored state for ${stack.configDir}. Check the encryption passphrase.`)
      }
    }
    throw new Error(`OpenTofu could not read the state for ${stack.configDir}. Check the initialized stack and its PostgreSQL connection.`)
  }
}

export async function checkStackEncryption(
  stack: OpenTofuStack,
  options: OpenTofuStateOptions,
): Promise<OpenTofuStateEncryptionResult> {
  const stdout = await readStackResourceList(stack, options)
  return stdout === undefined
    ? 'empty'
    : 'verified'
}

export async function listStackResourceAddresses(
  stack: OpenTofuStack,
  options: OpenTofuStateOptions,
): Promise<readonly string[] | undefined> {
  const stdout = await readStackResourceList(stack, options)
  if (stdout === undefined) {
    return undefined
  }

  const addresses: string[] = []
  try {
    for (const line of stdout.trim().split(/\r?\n/).filter(Boolean)) {
      const event = JSON.parse(line) as { 'type'?: string, '@message'?: unknown }
      if (event.type === 'resource_address') {
        const address = event['@message']
        if (typeof address !== 'string' || address === '') {
          throw new TypeError('OpenTofu returned an invalid resource address.')
        }
        addresses.push(address)
      }
    }
  }
  catch {
    throw new Error(`OpenTofu returned an invalid resource list for ${stack.configDir}.`)
  }
  return addresses
}

export async function readStackOutput(
  stack: OpenTofuStack,
  options: OpenTofuStateOptions,
  name: string,
): Promise<unknown> {
  if (!/^[A-Z_][\w-]*$/i.test(name)) {
    throw new Error('OpenTofu requires a valid output name.')
  }
  await initializedRuntime(stack, options.rootDir)
  const invocation = makeInvocation(stack, options, {
    command: 'output',
    args: ['-json', name],
  })
  try {
    const { stdout } = await executeFile('docker', invocation.args, invocation.options)
    return JSON.parse(stdout) as unknown
  }
  catch {
    throw new Error(`OpenTofu could not read output ${name} for ${stack.configDir}.`)
  }
}

export async function planStack(
  stack: OpenTofuStack,
  options: OpenTofuStateOptions,
  providerEnv: Record<string, string>,
): Promise<string | undefined> {
  const dataDir = await initializedRuntime(stack, options.rootDir)
  const directory = await mkdtemp(join(dataDir, 'plan-'))
  const code = await runOpenTofu(stack, options, {
    command: 'plan',
    args: ['-input=false', '-detailed-exitcode', `-out=${containerPlanPath}`],
    providerEnv,
    planDirectory: directory,
  })
  const savedPlan = join(directory, planName)
  if (code === 2) {
    await access(savedPlan)
    return savedPlan
  }
  if (code !== 0) {
    throw new Error(`OpenTofu plan failed for ${stack.configDir} (${code}).`)
  }
  await rm(savedPlan, { force: true })
  await rmdir(directory)
  return undefined
}

export async function applyStack(
  stack: OpenTofuStack,
  options: OpenTofuStateOptions,
  providerEnv: Record<string, string>,
  planPath: string,
): Promise<void> {
  const dataDir = await initializedRuntime(stack, options.rootDir)
  const directory = dirname(planPath)
  if (!isAbsolute(planPath) || basename(planPath) !== planName || !basename(directory).startsWith('plan-')
    || relative(dataDir, dirname(directory)) !== '') {
    throw new Error(`OpenTofu requires a saved plan from the runtime directory of ${stack.configDir}.`)
  }
  await access(planPath)
  const code = await runOpenTofu(stack, options, {
    command: 'apply',
    args: ['-input=false', containerPlanPath],
    providerEnv,
    planDirectory: directory,
  })
  if (code !== 0) {
    throw new Error(`OpenTofu apply failed for ${stack.configDir} (${code}).`)
  }
}
