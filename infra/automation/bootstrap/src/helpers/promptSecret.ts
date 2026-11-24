import process from 'node:process'
import { isCancel, password } from '@clack/prompts'
import { BootstrapCancelledError } from '../errors/BootstrapCancelled.error'

export async function promptSecret(options: Parameters<typeof password>[0], environmentValue?: string): Promise<string> {
  if (environmentValue) {
    const { validate } = options
    const error = typeof validate === 'function'
      ? validate(environmentValue)
      : (await validate?.['~standard'].validate(environmentValue))?.issues?.[0]?.message
    if (error) {
      const message = error instanceof Error
        ? error.message
        : error
      throw new Error(`${options.message}: ${message}`)
    }
    return environmentValue
  }

  const value = await password({ ...options, output: process.stderr })
  if (isCancel(value)) {
    throw new BootstrapCancelledError()
  }
  return value
}
