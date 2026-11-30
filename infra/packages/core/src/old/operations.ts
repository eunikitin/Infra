import type { OperationContext } from './context'

export type ServiceOperation<TResult = unknown> = (
  context: OperationContext,
) => Promise<TResult>

export type HealthOperation<TResult = unknown> = ServiceOperation<TResult>
export type BackupOperation<TResult = unknown> = ServiceOperation<TResult>
export type RestoreOperation<TResult = unknown> = ServiceOperation<TResult>
export type BootstrapOperation<TResult = unknown> = ServiceOperation<TResult>

export interface ServiceOperations {
  health?: HealthOperation
  backup?: BackupOperation
  restore?: RestoreOperation
  bootstrap?: BootstrapOperation
  [operationName: string]: ServiceOperation | undefined
}

export interface InfraService {
  name: string
  operations: ServiceOperations
}

export enum ServiceOperationStatus {
  Success = 'success',
  Unsupported = 'unsupported',
  Failed = 'failed',
}

export type ServiceOperationResult<TResult = unknown>
  = | { service: string, status: ServiceOperationStatus.Success, result: TResult }
    | { service: string, status: ServiceOperationStatus.Unsupported }
    | { service: string, status: ServiceOperationStatus.Failed, error: string }
