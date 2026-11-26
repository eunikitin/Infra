import type { InfraService } from '@infra/core'
import { bootstrap } from './operations/bootstrap'

export { authorizeChatGptAccounts } from './lib/chatGptAuthorization'
export type { ChatGptAuthDeployment } from './lib/chatGptAuthorization'
export { getLiteLlmCredentials } from './lib/credentials'
export { ensureLiteLlmVirtualKeySecrets } from './lib/virtualKeySecrets'
export type { LiteLlmBootstrapResult } from './operations/bootstrap'
export { bootstrap }

export const service = {
  name: 'litellm',
  operations: { bootstrap },
} satisfies InfraService
