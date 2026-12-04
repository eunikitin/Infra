import { log } from '@clack/prompts'
import { clusters } from '@infra/entry'
import { generateConfigurationPlan } from '@infra/orchestration'
import { context } from './context'
import { showConfigurationPlan } from './showConfigurationPlan'

export async function planService(address: string): Promise<void> {
  const plan = await generateConfigurationPlan(context, clusters, address)
  if (plan) {
    showConfigurationPlan(plan)
  }
  else {
    log.message(`No configuration to manage for ${address}.`, { spacing: 0, withGuide: false })
  }
}
