import type {
  ConvertibleAcceptance,
  ConvertibleCancellation,
  ConvertibleConversion,
  ConvertibleIssuance,
  ConvertibleRetraction,
  ConvertibleTransfer,
  Document,
  EquityCompensationAcceptance,
  EquityCompensationCancellation,
  EquityCompensationExercise,
  ObjectEquityCompensationIssuanceTransactionV1 as EquityCompensationIssuance,
  EquityCompensationRelease,
  EquityCompensationRetraction,
  EquityCompensationTransfer,
  Financing,
  Issuer,
  IssuerAuthorizedSharesAdjustment,
  Stakeholder,
  StakeholderStatusChangeEvent,
  StockAcceptance,
  StockCancellation,
  StockClass,
  StockClassAuthorizedSharesAdjustment,
  StockClassConversionRatioAdjustment,
  StockClassSplit,
  StockConversion,
  StockIssuance,
  StockLegendTemplate,
  StockPlan,
  StockPlanPoolAdjustment,
  StockPlanReturnToPool,
  StockReissuance,
  StockRepurchase,
  StockRetraction,
  StockTransfer,
  TerminationWindow,
  Valuation,
  VestingAcceleration,
  ObjectVestingEventTransactionV1 as VestingEvent,
  VestingStart,
  ObjectVestingTermsV1 as VestingTerms,
  WarrantAcceptance,
  WarrantCancellation,
  WarrantExercise,
  WarrantIssuance,
  WarrantRetraction,
  WarrantTransfer,
} from './generated.ts'

export type {
  AllocationType,
  CapitalizationDefinitionRules,
  CompensationType,
  ConvertibleAcceptance,
  ConvertibleCancellation,
  ConvertibleConversion,
  ConvertibleIssuance,
  ConvertibleRetraction,
  ConvertibleTransfer,
  ConvertibleType,
  Document,
  EquityCompensationAcceptance,
  EquityCompensationCancellation,
  EquityCompensationExercise,
  ObjectEquityCompensationIssuanceTransactionV1 as EquityCompensationIssuance,
  EquityCompensationRelease,
  EquityCompensationRetraction,
  EquityCompensationTransfer,
  Financing,
  Issuer,
  IssuerAuthorizedSharesAdjustment,
  Monetary,
  NoteConversionMechanism,
  Numeric,
  ObjectReference,
  OptionType,
  Ratio,
  SecurityExemption,
  Stakeholder,
  StakeholderRelationshipType,
  StakeholderStatusChangeEvent,
  StakeholderStatusType,
  StakeholderType,
  StockAcceptance,
  StockCancellation,
  StockClass,
  StockClassAuthorizedSharesAdjustment,
  StockClassConversionRatioAdjustment,
  StockClassSplit,
  StockClassType,
  StockConversion,
  StockIssuance,
  StockIssuanceType,
  StockLegendTemplate,
  StockPlan,
  StockPlanCancellationBehaviorType,
  StockPlanPoolAdjustment,
  StockPlanReturnToPool,
  StockReissuance,
  StockRepurchase,
  StockRetraction,
  StockTransfer,
  TerminationWindow,
  Valuation,
  Vesting,
  VestingAcceleration,
  VestingCondition,
  VestingConditionPortion,
  VestingDayOfMonth,
  ObjectVestingEventTransactionV1 as VestingEvent,
  VestingStart,
  ObjectVestingTermsV1 as VestingTerms,
  WarrantAcceptance,
  WarrantCancellation,
  WarrantExercise,
  WarrantIssuance,
  WarrantRetraction,
  WarrantTransfer,
} from './generated.ts'

export type IsoDate = string

export type SecurityIssuance =
  | StockIssuance
  | EquityCompensationIssuance
  | ConvertibleIssuance
  | WarrantIssuance

export type VestingTransaction =
  VestingStart | VestingEvent | VestingAcceleration

export type SecurityTransaction =
  | SecurityIssuance
  | VestingTransaction
  | StockTransfer
  | StockCancellation
  | StockRepurchase
  | StockAcceptance
  | StockRetraction
  | StockReissuance
  | StockConversion
  | EquityCompensationExercise
  | EquityCompensationCancellation
  | EquityCompensationRelease
  | EquityCompensationRetraction
  | EquityCompensationAcceptance
  | EquityCompensationTransfer
  | ConvertibleConversion
  | ConvertibleCancellation
  | ConvertibleAcceptance
  | ConvertibleRetraction
  | ConvertibleTransfer
  | WarrantExercise
  | WarrantCancellation
  | WarrantAcceptance
  | WarrantRetraction
  | WarrantTransfer
  | StockPlanReturnToPool

export type Transaction =
  | SecurityTransaction
  | StockClassSplit
  | StockClassAuthorizedSharesAdjustment
  | StockClassConversionRatioAdjustment
  | StockPlanPoolAdjustment
  | IssuerAuthorizedSharesAdjustment
  | StakeholderStatusChangeEvent

export type OcfObject =
  | Issuer
  | Stakeholder
  | StockClass
  | StockPlan
  | VestingTerms
  | Valuation
  | StockLegendTemplate
  | Financing
  | Document
  | Transaction

export const isSecurityTransaction = (
  tx: Transaction,
): tx is SecurityTransaction => 'security_id' in tx

/** A stock class, a plan, or the company, whose events a history lists. */
export type EventSubject =
  | { kind: 'stockClass'; stockClassId: string }
  | { kind: 'plan'; planId: string }
  | { kind: 'issuer' }

export type CapTableEvent =
  | StockClassSplit
  | StockClassAuthorizedSharesAdjustment
  | StockClassConversionRatioAdjustment
  | StockPlanPoolAdjustment
  | StockPlanReturnToPool
  | IssuerAuthorizedSharesAdjustment

/** The class, plan or company that owns an event, even when it names a security. */
export function eventWithSubject(
  object: OcfObject,
): { event: CapTableEvent; subject: EventSubject } | undefined {
  switch (object.object_type) {
    case 'TX_STOCK_CLASS_SPLIT':
    case 'TX_STOCK_CLASS_AUTHORIZED_SHARES_ADJUSTMENT':
    case 'TX_STOCK_CLASS_CONVERSION_RATIO_ADJUSTMENT':
      return {
        event: object,
        subject: { kind: 'stockClass', stockClassId: object.stock_class_id },
      }
    case 'TX_STOCK_PLAN_POOL_ADJUSTMENT':
    case 'TX_STOCK_PLAN_RETURN_TO_POOL':
      return {
        event: object,
        subject: { kind: 'plan', planId: object.stock_plan_id },
      }
    case 'TX_ISSUER_AUTHORIZED_SHARES_ADJUSTMENT':
      return { event: object, subject: { kind: 'issuer' } }
    default:
      return undefined
  }
}

const TERMINATION_PREFIX = 'TERMINATION_'

/** The reason for a termination status; absent for any other status. */
export const terminationReason = (
  status: StakeholderStatusChangeEvent['new_status'],
): TerminationWindow['reason'] | undefined =>
  status.startsWith(TERMINATION_PREFIX)
    ? (status.slice(TERMINATION_PREFIX.length) as TerminationWindow['reason'])
    : undefined

/** Security IDs created by the transaction, excluding its subject. */
export const relatedSecurityIds = (tx: SecurityTransaction): string[] => [
  ...('resulting_security_ids' in tx ? tx.resulting_security_ids : []),
  ...('balance_security_id' in tx && tx.balance_security_id
    ? [tx.balance_security_id]
    : []),
]

export const isIssuance = (object: {
  object_type: string
}): object is SecurityIssuance =>
  object.object_type === 'TX_STOCK_ISSUANCE' ||
  object.object_type === 'TX_EQUITY_COMPENSATION_ISSUANCE' ||
  object.object_type === 'TX_PLAN_SECURITY_ISSUANCE' ||
  object.object_type === 'TX_CONVERTIBLE_ISSUANCE' ||
  object.object_type === 'TX_WARRANT_ISSUANCE'

export const explicitVestings = (issuance: SecurityIssuance) =>
  'vestings' in issuance ? issuance.vestings : undefined

/** Explicit vestings override the issuance's terms. */
export function effectiveVestingTermsId(issuance: SecurityIssuance) {
  if (explicitVestings(issuance)) return undefined
  return 'vesting_terms_id' in issuance ? issuance.vesting_terms_id : undefined
}

/** The cliff installment, absent for a period without a cliff. */
export const vestingCliffInstallment = (installment: number | undefined) =>
  installment !== undefined && installment >= 2 ? installment : undefined

const optionTypes = ['OPTION_ISO', 'OPTION_NSO', 'OPTION'] as const
const options = new Set<string>(optionTypes)

export const isOptionType = (
  value: unknown,
): value is (typeof optionTypes)[number] =>
  typeof value === 'string' && options.has(value)

/** Equity compensation issuances use either OCF tag. */
export const isAwardIssuance = (
  issuance: SecurityIssuance | undefined,
): issuance is EquityCompensationIssuance =>
  issuance?.object_type === 'TX_EQUITY_COMPENSATION_ISSUANCE' ||
  issuance?.object_type === 'TX_PLAN_SECURITY_ISSUANCE'

/** Whether an issuance grants options, including OCF's legacy tag. */
export const isOption = (
  issuance: SecurityIssuance | undefined,
): issuance is EquityCompensationIssuance & {
  compensation_type: (typeof optionTypes)[number]
} => isAwardIssuance(issuance) && isOptionType(issuance.compensation_type)

/** Whether an option was designated an ISO, including OCF's legacy tag. */
export const isIsoOption = (
  issuance: SecurityIssuance,
): issuance is EquityCompensationIssuance &
  (
    | { compensation_type: 'OPTION_ISO' }
    | { compensation_type: 'OPTION'; option_grant_type: 'ISO' }
  ) =>
  isOption(issuance) &&
  (issuance.compensation_type === 'OPTION_ISO' ||
    (issuance.compensation_type === 'OPTION' &&
      issuance.option_grant_type === 'ISO'))

/** Whether this cancellation is for an award, including OCF's legacy tag. */
export const isAwardCancellation = (
  tx: Transaction,
): tx is EquityCompensationCancellation =>
  tx.object_type === 'TX_EQUITY_COMPENSATION_CANCELLATION' ||
  tx.object_type === 'TX_PLAN_SECURITY_CANCELLATION'

export const isEquityCompensationExercise = (
  tx: Transaction,
): tx is EquityCompensationExercise =>
  tx.object_type === 'TX_EQUITY_COMPENSATION_EXERCISE' ||
  tx.object_type === 'TX_PLAN_SECURITY_EXERCISE'

/** Whether an award type uses an OCF base price. */
export const isSar = (type: unknown): type is 'CSAR' | 'SSAR' =>
  type === 'CSAR' || type === 'SSAR'

/** The OCF property that stores an exercise or base price. */
export const exercisePriceKey = (compensationType: unknown) =>
  isSar(compensationType) ? 'base_price' : 'exercise_price'

export const isVestingTransaction = (
  tx: Transaction,
): tx is VestingTransaction =>
  tx.object_type === 'TX_VESTING_START' ||
  tx.object_type === 'TX_VESTING_EVENT' ||
  tx.object_type === 'TX_VESTING_ACCELERATION'
