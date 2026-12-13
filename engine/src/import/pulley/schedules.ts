import type { Vesting } from '../../ocf/index.ts'
import type { MonthlySchedule } from '../../terms.ts'

/**
 * What one of Pulley's named vesting schedules means; the export names a
 * schedule but never defines it.
 */
export type Schedule =
  /** Vested in full on issuance. */
  | { type: 'immediate' }
  | ({ type: 'monthly' } & MonthlySchedule)
  /** Fixed dates and amounts, for a single grant's bespoke schedule. */
  | { type: 'dated'; vestings: [Vesting, ...Vesting[]] }
