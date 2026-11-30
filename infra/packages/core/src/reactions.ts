export type BackupRequirement
  = | { type: 'none' }
    | { type: 'specific', components: readonly string[] }
    | { type: 'service', service: string }
    | { type: 'full' }

export interface ServiceReaction {
  type: string
  reason?: string
  backup: BackupRequirement
  apply: () => Promise<void>
}

export interface ConfigurationChangeReaction extends ServiceReaction {
  requiresConfirmation: boolean
}
