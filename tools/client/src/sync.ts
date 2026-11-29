import type { ClientContext } from './context'
import type { Change } from './files'
import { mkdir } from 'node:fs/promises'
import process from 'node:process'
import lockfile from 'proper-lockfile'
import { ClientError, describeError } from './ClientError'
import { clientDirectory, loadContext } from './context'
import { planLiteLlm, planMcp } from './resources/codex'
import { planLangfuse } from './resources/langfuse'
import { planPaseo } from './resources/paseo'
import { planHosts, planRootCa } from './resources/system'
import { planVerdaccio } from './resources/verdaccio'

type ResourceName = 'root-ca' | 'hosts' | 'litellm' | 'paseo' | 'verdaccio' | 'mcp' | 'langfuse'

interface Resource {
  dependsOn: ResourceName[]
  plan: (context: ClientContext) => Promise<Change[] | null>
}

const resources: Record<ResourceName, Resource> = {
  'root-ca': { dependsOn: [], plan: planRootCa },
  'hosts': { dependsOn: ['root-ca'], plan: planHosts },
  'litellm': { dependsOn: ['hosts'], plan: planLiteLlm },
  'paseo': { dependsOn: ['litellm'], plan: planPaseo },
  'verdaccio': { dependsOn: ['hosts'], plan: planVerdaccio },
  'mcp': { dependsOn: ['litellm'], plan: planMcp },
  'langfuse': { dependsOn: ['hosts'], plan: planLangfuse },
}

export const resourceNames = Object.keys(resources) as ResourceName[]

function order(requested?: ResourceName): Set<ResourceName> {
  const selected = new Set<ResourceName>()
  function add(name: ResourceName): void {
    if (!selected.has(name)) {
      resources[name].dependsOn.forEach(add)
      selected.add(name)
    }
  }
  const targets = requested === undefined ? resourceNames : [requested]
  targets.forEach(add)
  return selected
}

async function reconcile(context: ClientContext, apply: boolean, requested?: ResourceName): Promise<void> {
  const failed = new Set<ResourceName>()
  for (const name of order(requested)) {
    const { dependsOn, plan } = resources[name]
    const dependency = dependsOn.find(required => failed.has(required))
    if (dependency !== undefined) {
      failed.add(name)
      console.error(`${name}\tskipped because ${dependency} failed`)
      continue
    }
    try {
      const changes = await plan(context)
      if (changes === null) {
        console.log(`${name}\tnot configured`)
      }
      else if (changes.length === 0) {
        console.log(`${name}\tup to date`)
      }
      else if (!apply) {
        console.log(`${name}\tchanges required`)
        process.exitCode = 1
      }
      else {
        for (const change of changes) {
          await change()
        }
        if ((await plan(context))?.length) {
          throw new ClientError('The resource still differs after synchronization.')
        }
        console.log(`${name}\tupdated`)
      }
    }
    catch (error) {
      console.error(`${name}\t${describeError(error)}`)
      failed.add(name)
    }
  }
  if (failed.size > 0) {
    process.exitCode = 1
  }
}

export async function sync(apply: boolean, requested?: ResourceName): Promise<void> {
  const directory = clientDirectory()
  if (!apply) {
    await reconcile(await loadContext(directory), false, requested)
    return
  }
  await mkdir(directory, { recursive: true })
  const release = await lockfile.lock(directory, { stale: 60_000 }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ELOCKED') {
      throw new ClientError('Another infra-client pull is in progress.')
    }
    throw error
  })
  try {
    await reconcile(await loadContext(directory), true, requested)
  }
  finally {
    await release()
  }
}
