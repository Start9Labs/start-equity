import type { Decimal } from './decimal.ts'
import { documentName, documentsForHolder } from './documents.ts'
import { exercisableAt } from './exercise.ts'
import { awaitingAcceptanceIds } from './issue.ts'
import {
  accelerable,
  snapshot,
  type Holding,
  type Security,
  type Snapshot,
} from './ledger.ts'
import { noteView } from './note.ts'
import {
  effectiveVestingTermsId,
  exercisePriceKey,
  explicitVestings,
  isIsoOption,
  isOption,
  relatedSecurityIds,
  type IsoDate,
  type Monetary,
  type Numeric,
  type SecurityIssuance,
  type SecurityTransaction,
  type VestingTerms,
} from './ocf/index.ts'
import type { Package } from './package.ts'
import { describeVestingTerms } from './terms.ts'
import { knownLastDay } from './windows.ts'

const money = ({ amount, currency }: Monetary): Monetary => ({
  amount,
  currency,
})

const instrumentType = (issuance: SecurityIssuance) => {
  switch (issuance.object_type) {
    case 'TX_CONVERTIBLE_ISSUANCE':
      return issuance.convertible_type
    case 'TX_STOCK_ISSUANCE':
      return issuance.issuance_type
    case 'TX_WARRANT_ISSUANCE':
      return undefined
    default:
      return issuance.option_grant_type ?? issuance.compensation_type
  }
}

type HistoryAmount =
  { money: Monetary } | { quantity: Numeric; currency?: string }

const historyAmount = (
  tx: SecurityTransaction,
  currency?: string,
): HistoryAmount | undefined => {
  if ('investment_amount' in tx) return { money: money(tx.investment_amount) }
  if ('amount' in tx) return { money: money(tx.amount) }
  if ('quantity_converted' in tx && tx.quantity_converted)
    return { quantity: tx.quantity_converted, currency }
  if ('quantity' in tx && typeof tx.quantity === 'string')
    return { quantity: tx.quantity }
  return undefined
}

function vestingScheduleView(
  issuance: SecurityIssuance,
  vestingTerms: readonly VestingTerms[],
) {
  const termsId = effectiveVestingTermsId(issuance)
  const terms = vestingTerms.find(t => t.id === termsId)
  if (terms) {
    return { name: terms.name, description: describeVestingTerms(terms) }
  }
  if (explicitVestings(issuance)) {
    return { name: 'Fixed dates', description: 'Vests on the dates listed.' }
  }
  return null
}

function securityView(
  security: Security,
  visible: ReadonlyMap<string, Security>,
  { stockPlans, vestingTerms, financings }: Package,
  state: Pick<Snapshot, 'asOf' | 'stockClasses' | 'securities'>,
  awaitingAcceptance: boolean,
) {
  const {
    id,
    kind,
    stakeholderId,
    customId,
    date,
    status,
    issuance,
    currency,
  } = security
  const price =
    'share_price' in issuance
      ? issuance.share_price
      : 'compensation_type' in issuance
        ? issuance[exercisePriceKey(issuance.compensation_type)]
        : 'exercise_price' in issuance
          ? issuance.exercise_price
          : undefined
  const available = exercisableAt(stockPlans, state, security)
  const grant = security.vestsWith ? visible.get(security.vestsWith) : undefined
  const financing = financings.find(f => f.issuance_ids.includes(issuance.id))
  return {
    id,
    kind,
    stakeholderId,
    customId,
    date,
    status,
    accepted: security.accepted ?? null,
    awaitingAcceptance,
    currency,
    instrumentType: instrumentType(issuance),
    noteTerms: noteView(issuance),
    isIso: isIsoOption(issuance),
    stockClassId: security.stockClassId,
    stockPlanId: security.stockPlanId,
    price: price && money(price),
    exerciseTerms: 'terms' in available ? available.terms : undefined,
    /** What can be exercised now, including scheduled vesting for an early exercisable option. */
    exercisable: 'quantity' in available ? available.quantity.toFixed() : '0',
    earlyExercisable: !!(isOption(issuance) && issuance.early_exercisable),
    expires: isOption(issuance)
      ? (knownLastDay(issuance, security.terminations) ?? null)
      : null,
    exerciseWindows: isOption(issuance)
      ? issuance.termination_exercise_windows
      : null,
    quantity: security.quantity.toFixed(),
    outstanding: security.outstanding.toFixed(),
    transferred: security.transferred.toFixed(),
    cancelled: security.cancelled.toFixed(),
    repurchased: security.repurchased.toFixed(),
    exercised: security.exercised.toFixed(),
    vested: security.vested.toFixed(),
    unvested: security.unvested.toFixed(),
    accelerable: accelerable(security, state).toFixed(),
    vestsWith: grant && { id: grant.id, customId: grant.customId },
    financing: financing ? { id: financing.id, name: financing.name } : null,
    /** Linked stock names the grant's schedule. */
    vestingSchedule: vestingScheduleView(
      grant?.issuance ?? issuance,
      vestingTerms,
    ),
    schedule: security.schedule.map(({ date, quantity }) => ({
      date,
      quantity: quantity.toFixed(),
    })),
    history: security.transactions.map(tx => ({
      id: tx.id,
      date: tx.date,
      objectType: tx.object_type,
      amount: historyAmount(tx, currency),
      relatedIds: relatedSecurityIds(tx).filter(id => visible.has(id)),
    })),
  }
}

export type SecurityView = ReturnType<typeof securityView>

/** Display fields for visible securities. Related links stay within that set. */
export function securityViews(
  pkg: Package,
  state: Snapshot,
  visible: ReadonlyMap<string, Security> = state.securities,
): SecurityView[] {
  const waiting = awaitingAcceptanceIds(pkg, visible)
  return [...visible.values()].map(security =>
    securityView(security, visible, pkg, state, waiting.has(security.id)),
  )
}

const quantities = (amounts: ReadonlyMap<string, Decimal>) =>
  [...amounts].map(([id, value]) => [id, value.toFixed()] as const)

/** A stakeholder's quantities, without company-wide denominators. */
export function holdingView(holding: Holding) {
  return {
    stock: quantities(holding.stock),
    convertibles: quantities(holding.convertibles),
    equityCompensation: holding.equityCompensation.toFixed(),
    equityCompensationVested: holding.equityCompensationVested.toFixed(),
    warrants: holding.warrants.toFixed(),
    fullyDiluted: holding.fullyDiluted.toFixed(),
  }
}

/** One stakeholder's as-of view, without counterparty records, unstructured notes or company totals. */
export function holderEquity(
  pkg: Package,
  stakeholderId: string,
  asOf: IsoDate,
) {
  const holder = pkg.stakeholders.find(
    stakeholder => stakeholder.id === stakeholderId,
  )
  if (!holder) return null
  const state = snapshot(pkg, asOf)
  const own = new Map(
    [...state.securities].filter(
      ([, security]) => security.stakeholderId === stakeholderId,
    ),
  )
  const securities = securityViews(pkg, state, own)
  const classes = new Set(securities.map(security => security.stockClassId))
  const plans = new Set(securities.map(security => security.stockPlanId))
  const documents = documentsForHolder(pkg, stakeholderId).flatMap(
    ({ doc, securityIds, transactions, financings, attachedToStakeholder }) => {
      const visibleSecurities = securityIds.filter(id => own.has(id))
      const transactionIds = transactions
        .filter(tx => own.has(tx.securityId))
        .map(tx => tx.id)
      const financingIds = financings
        .filter(financing => financing.securityIds.some(id => own.has(id)))
        .map(financing => financing.id)
      return visibleSecurities.length ||
        transactionIds.length ||
        financingIds.length ||
        attachedToStakeholder
        ? [
            {
              id: String(doc.id),
              name: documentName(doc),
              securityIds: visibleSecurities,
              transactionIds,
              financingIds,
              attachedToStakeholder,
            },
          ]
        : []
    },
  )
  return {
    issuerName: pkg.issuer.legal_name,
    stakeholder: {
      id: holder.id,
      object_type: holder.object_type,
      name: { legal_name: holder.name.legal_name },
      stakeholder_type: holder.stakeholder_type,
      current_relationship: holder.current_relationship,
    },
    holding: holdingView(state.holdings.get(stakeholderId)!),
    securities,
    stockClassNames: pkg.stockClasses
      .filter(c => classes.has(c.id))
      .map(c => [c.id, c.name] as const),
    stockPlanNames: pkg.stockPlans
      .filter(p => plans.has(p.id))
      .map(p => [p.id, p.plan_name] as const),
    documents,
  }
}

export type HolderEquity = NonNullable<ReturnType<typeof holderEquity>>
