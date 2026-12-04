import type { BackupRequirement } from '@infra/core'
import type { ConfigurationPlan } from '@infra/orchestration'
import { log } from '@clack/prompts'

function describeBackup(backup: BackupRequirement): string {
  switch (backup.type) {
    case 'specific':
      return `specific (${backup.components.join(', ')})`
    case 'service':
      return `service (${backup.service})`
    default:
      return backup.type
  }
}

export function showConfigurationPlan({ address, changes, reaction }: ConfigurationPlan): void {
  const files = [...changes]
    .filter(([, change]) => change.type !== 'unchanged')
    .map(([path, change]) => `  ${change.type}  ${path}`)

  log.message([
    `Configuration plan for ${address}`,
    '',
    ...(files.length > 0
      ? ['File changes', ...files]
      : ['No file changes.']),
    '',
    `Reaction  ${reaction.type}`,
    ...(reaction.reason
      ? [`Reason  ${reaction.reason}`]
      : []),
    `Confirmation  ${reaction.requiresConfirmation ? 'required' : 'none'}`,
    `Backup  ${describeBackup(reaction.backup)}`,
  ], { spacing: 0, withGuide: false })
}
