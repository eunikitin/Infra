import type { OrchestrationContext } from '@infra/orchestration'
import { log } from '@clack/prompts'
import { ROOT_PATH } from '@infra/core'

export const context: OrchestrationContext = {
  infrastructureRootPath: ROOT_PATH,
  logger: log,
}
