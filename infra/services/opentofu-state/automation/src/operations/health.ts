import type { HealthOperation } from '@infra/core'

// Placeholder for exercising the CLI operation.
export const health: HealthOperation<void> = () => Promise.resolve()
