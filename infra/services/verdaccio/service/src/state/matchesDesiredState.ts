import type { ActualState } from './getActualState'
import type { DesiredState } from './getDesiredState'

export function matchesDesiredState(desired: DesiredState, actual: ActualState): boolean {
  return actual.ready
    && actual.configSha256 === desired.configSha256
    && actual.composeHash === desired.composeHash
}
