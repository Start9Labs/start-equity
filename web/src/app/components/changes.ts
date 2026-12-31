import type { FieldChange } from '@start-equity/engine'
import { formatQuantity, sentence } from '../pipes/format'
import { COMPENSATION_TYPES, ISSUANCE_TYPES } from '../routes/drafts/labels'
import type { ChangeEntry } from '../services/api.service'
import type { CapTableService } from '../services/cap-table.service'

const ACTIONS: Record<string, string> = {
  'security.modified': 'Modified',
  'security.issued': 'Issued',
  'security.accepted': 'Accepted',
  'security.retracted': 'Retracted',
  'security.transferred': 'Transferred',
  'security.cancelled': 'Cancelled',
  'security.repurchased': 'Repurchased',
  'security.vesting': 'Recorded vesting of',
  'security.returned_to_pool': 'Returned to the pool from',
  'security.reversed': 'Reversed a transaction on',
  'security.converted': 'Converted',
  'stock_class.split': 'Split',
  'stock_class.authorized': 'Changed the authorized shares of',
  'issuer.authorized': 'Changed the company’s authorized shares:',
  'stock_class.ratio': 'Changed the conversion ratio of',
  'stock_plan.reserved': 'Changed the reserve of',
  'repurchase_terms.changed': 'Changed the repurchase terms of',
  'option_terms.changed': 'Changed the option terms of',
  'object.added': 'Added',
  'stakeholder.terminated': 'Terminated',
  'stakeholder.termination_reversed': 'Reversed the termination of',
  'object.edited': 'Edited',
  'object.removed': 'Deleted',
  'ledger.appended': 'Recorded a transaction on',
  'cap_table.replaced': 'Replaced the cap table',
  'draft.deleted': 'Deleted a draft',
  'round.deleted': 'Deleted the pro forma',
  'round.closed': 'Closed the pro forma',
  'user.invited': 'Invited',
  'user.reinvited': 'Sent a new invitation to',
  'user.role_changed': 'Changed the role of',
  'user.removed': 'Removed',
  'user.activated': 'Set their password:',
  'user.password_changed': 'Changed their password:',
  'user.email_changed': 'Changed their sign-in email to',
  'user.password_reset': 'Reset their password:',
  'user.password_reset_issued': 'Made a password reset link for',
  'user.password_reset_requested': 'Password reset requested for',
  'user.stakeholder_linked': 'Linked a stakeholder to',
  'user.stakeholder_unlinked': 'Unlinked the stakeholder of',
  'user.sso_created': 'Joined through single sign-on:',
  'user.sso_linked': 'Linked to single sign-on:',
  'user.sso_unlinked': 'Turned off single sign-on for',
  'security.acceptance_reminded': 'Asked for acceptance of',
  'exercise.requested': 'Requested to exercise',
  'exercise.approved': 'Approved the exercise of',
  'exercise.rejected': 'Rejected the exercise of',
  'security.exercised': 'Recorded an exercise of',
  'document.added': 'Added the document',
  'document.removed': 'Removed the document',
  'signing_service.connected': 'Connected the signing service',
  'signing_service.disconnected': 'Disconnected the signing service',
  'agreement.sent': 'Sent an agreement to sign for',
  'agreement.stopped': 'Stopped the agreement for',
  'amendment.sent': 'Sent an amendment to sign for',
  'amendment.stopped': 'Stopped the amendment for',
  'amendment.signed': 'Attached the signed amendment of',
  'board_consent.sent': 'Sent a consent to approve',
  'board_consent.recorded': 'Recorded the approval of',
  'board_consent.approved': 'Everyone signed the consent on',
  'board_consent.stopped': 'Stopped a consent',
  'board_consent.late': 'Kept a stopped consent signed on',
  'plan_agreement.changed': 'Changed the agreements of',
}

export const actionLabel = (action: string) => ACTIONS[action] ?? action

/** A changed value as people read it: names for references, grouped digits for numbers. */
export function changeValue(
  { key }: Pick<FieldChange, 'key'>,
  value: string,
  capTable?: CapTableService,
): string {
  if (!value) return '—'
  switch (key) {
    case 'stakeholder_id':
      return capTable?.stakeholders().get(value)?.name.legal_name ?? value
    case 'stock_class_id':
    case 'stock_class_ids':
    case 'converts_to':
      return capTable?.classNames().get(value) ?? value
    case 'stock_plan_id':
      return capTable?.planNames().get(value) ?? value
    case 'vesting_terms_id':
      return (
        capTable?.package()?.vestingTerms.find(t => t.id === value)?.name ??
        value
      )
    case 'issuance_type':
      return ISSUANCE_TYPES[value as keyof typeof ISSUANCE_TYPES] ?? value
    case 'compensation_type':
      return (
        COMPENSATION_TYPES[value as keyof typeof COMPENSATION_TYPES] ?? value
      )
    case 'quantity':
    case 'initial_shares_authorized':
    case 'initial_shares_reserved':
    case 'price_per_share':
    case 'par_value':
    case 'share_price':
    case 'exercise_price':
    case 'investment_amount':
    case 'purchase_price':
    case 'cap':
      return formatQuantity(value)
    case 'class_type':
    case 'stakeholder_type':
    case 'current_relationship':
    case 'default_cancellation_behavior':
      return sentence(value.toLowerCase().replaceAll('_', ' '))
    case 'discount':
      return `${value}%`
    default:
      return value
  }
}

/** Each field change of an entry, as "Label: before → after". */
export const changeLines = (entry: ChangeEntry, capTable?: CapTableService) =>
  entry.changes.map(
    change =>
      `${change.label}: ${changeValue(change, change.before, capTable)} → ${changeValue(change, change.after, capTable)}`,
  )
