import type { ConfigurationPlan } from '@infra/orchestration'
import process from 'node:process'
import { confirm } from '@clack/prompts'
import { clusters } from '@infra/entry'
import { sync } from '@infra/orchestration'
import { context } from './context'
import { showConfigurationPlan } from './showConfigurationPlan'

async function confirmPlan({ address }: ConfigurationPlan): Promise<boolean> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('This configuration plan requires confirmation in an interactive terminal.')
  }

  return (await confirm({
    message: `Apply the configuration plan for ${address}?`,
    initialValue: false,
  })) === true
}

export async function syncService(address: string): Promise<void> {
  await sync(context, clusters, address, {
    onPlan: showConfigurationPlan,
    confirm: confirmPlan,
  })
}
