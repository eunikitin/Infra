import type { OpenTofuStack, OpenTofuStateOptions } from '@infra/opentofu'
import process from 'node:process'
import { confirm } from '@clack/prompts'
import { applyStack, checkStackEncryption, planStack } from '@infra/opentofu'
import { BootstrapCancelledError } from '../errors/BootstrapCancelled.error'

export async function applyApprovedStackPlan(
  name: string,
  stack: OpenTofuStack,
  state: OpenTofuStateOptions,
  providerEnv: Record<string, string>,
  variables: Record<string, string> = {},
  beforeApply?: () => Promise<void>,
): Promise<boolean> {
  const planPath = await planStack(stack, state, {
    ...providerEnv,
    ...variables,
  })
  if (planPath === undefined) {
    return false
  }

  if (!process.stdin.isTTY || !process.stderr.isTTY) {
    throw new Error(`Applying the saved ${name} plan requires an interactive terminal.`)
  }
  const approved = await confirm({
    message: `Apply the saved ${name} plan?`,
    initialValue: false,
    output: process.stderr,
  })
  if (approved !== true) {
    throw new BootstrapCancelledError()
  }

  await beforeApply?.()
  await applyStack(stack, state, providerEnv, planPath)
  if (await checkStackEncryption(stack, state) !== 'verified') {
    throw new Error(`The ${name} plan was applied, but its encrypted state could not be verified.`)
  }
  return true
}
