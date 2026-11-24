import process from 'node:process'
import { isCancel, password } from '@clack/prompts'
import { BootstrapCancelledError } from '../errors/BootstrapCancelled.error'

export async function promptSecret(options: Parameters<typeof password>[0]): Promise<string> {
  const value = await password({ ...options, output: process.stderr })
  if (isCancel(value)) {
    throw new BootstrapCancelledError()
  }
  return value
}
