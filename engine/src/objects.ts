import { documentsFor, referenceOf } from './documents.ts'
import {
  changedFields,
  checkField,
  monetary,
  setMonetaryAmount,
  setText,
  text,
  type FieldChange,
  type Loose,
} from './edit-fields.ts'
import {
  attributedTenPercentOwnerSince,
  setAttributedTenPercentOwnerSince,
} from './iso-grant.ts'
import {
  participationCap,
  planIncludesClassOn,
  planStockClassIds,
  ratioConversionRight,
  validateNewPlanSplits,
} from './ledger.ts'
import {
  isIssuance,
  type OcfObject,
  type SecurityIssuance,
  type StockClass,
  type StockPlan,
  type Transaction,
  type VestingTerms,
} from './ocf/index.ts'
import { EngineError, NO_COMPANY, type Package } from './package.ts'
import {
  buildVestingSchedule,
  describeVestingTerms,
  scheduleProblemText,
  scheduleParts,
  type SchedulePart,
} from './terms.ts'

/** The objects besides transactions that an admin adds and edits. */
export type ObjectKind = keyof typeof OBJECTS

export type ObjectFieldType =
  | 'text'
  | 'email'
  | 'date'
  | 'decimal'
  | 'whole'
  | 'choice'
  | 'stockClass'
  | 'vestingSchedule'

/** One field of an object's form. Values are text; empty means none. */
export interface ObjectField {
  key: string
  label: string
  type: ObjectFieldType
  optional: boolean
  hint?: string
  /** For `choice`: each value and its label. */
  choices?: Record<string, string>
}

interface Lens extends ObjectField {
  supports?(object: Loose, pkg: Package): boolean
  currency?(object: Loose | undefined, pkg: Package): string
  get(object: Loose): string
  set(object: Loose, value: string, pkg: Package): void
  /** Why a well-formed value is refused. */
  problem?(value: string, pkg: Package, id?: string): string | undefined
}

interface ObjectDefinition {
  collection: keyof Package
  objectType: NonNullable<OcfObject['object_type']>
  fields: Lens[]
  defaults?: Record<string, string>
  name?(object: Loose): string
  validateCandidate?(
    pkg: Package,
    before: Loose | undefined,
    after: Loose,
  ): void
}

/** The most common currency of stock issuances and convertible investments. */
export function packageCurrency(pkg: Package): string {
  const counts = new Map<string, number>()
  for (const tx of pkg.transactions) {
    const money =
      tx.object_type === 'TX_STOCK_ISSUANCE'
        ? tx.share_price
        : tx.object_type === 'TX_CONVERTIBLE_ISSUANCE'
          ? tx.investment_amount
          : undefined
    if (money) counts.set(money.currency, (counts.get(money.currency) ?? 0) + 1)
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'USD'
}

const field = (
  key: string,
  label: string,
  type: ObjectFieldType,
  optional = false,
  choices?: Record<string, string>,
): Lens => ({
  key,
  label,
  type,
  optional,
  ...(choices && { choices }),
  get: object => text(object[key]),
  set: (object, value) => setText(object, key, value),
})

const money = (key: string, label: string, optional = false): Lens => ({
  ...field(key, label, 'decimal', optional),
  currency: (object, pkg) =>
    (object && monetary(object, key)?.currency) ?? packageCurrency(pkg),
  get: object => monetary(object, key)?.amount ?? '',
  set: (object, value, pkg) =>
    setMonetaryAmount(object, key, value, () => packageCurrency(pkg)),
})

/** Issuances naming each schedule, even when explicit vestings override it (R-VEST-12). */
export function vestingScheduleReferences(
  pkg: Package,
): ReadonlyMap<string, readonly SecurityIssuance[]> {
  const references = new Map<string, SecurityIssuance[]>()
  for (const tx of pkg.transactions) {
    if (!isIssuance(tx) || !('vesting_terms_id' in tx)) continue
    const id = tx.vesting_terms_id
    if (id === undefined) continue
    const issuances = references.get(id)
    if (issuances) issuances.push(tx)
    else references.set(id, [tx])
  }
  return references
}

const scheduleReferenceText = (count: number) =>
  `${count} ${count === 1 ? 'security references' : 'securities reference'} this schedule`

/** The editable parts of an existing schedule, or why only its name can change (R-VEST-12). */
export function vestingScheduleEdit(
  pkg: Package,
  terms: VestingTerms,
):
  | { parts: SchedulePart[]; problem?: never; references?: never }
  | {
      problem: string
      parts?: never
      references?: readonly SecurityIssuance[]
    } {
  const references = vestingScheduleReferences(pkg).get(terms.id)
  if (references) {
    return {
      references,
      problem: `${scheduleReferenceText(references.length)}, so only its name can change. Modify a security to move it to another schedule.`,
    }
  }
  const parts = scheduleParts(terms)
  return parts
    ? { parts }
    : {
        problem:
          'The parts editor cannot reproduce this schedule. Only its name can change.',
      }
}

/** The package and removed schedule, or a refusal for a referenced schedule (R-VEST-12). */
export function removeVestingSchedule(pkg: Package, id: string) {
  const before = pkg.vestingTerms.find(t => t.id === id)
  if (!before) throw new EngineError(`No vesting schedule ${id}`)
  const references = vestingScheduleReferences(pkg).get(id)
  if (references) {
    throw new EngineError(
      `${scheduleReferenceText(references.length)}, so it can't be deleted`,
    )
  }
  if (documentsFor(pkg, referenceOf(before)).length) {
    throw new EngineError(
      "A document is attached to this schedule, so it can't be deleted",
    )
  }
  return {
    package: {
      ...pkg,
      vestingTerms: pkg.vestingTerms.filter(t => t.id !== id),
    },
    before,
  }
}

/** Read as the schedule in words; written as its parts in JSON (R-VEST-10, R-VEST-11). */
const schedule: Lens = {
  key: 'schedule',
  label: 'Schedule',
  type: 'vestingSchedule',
  optional: false,
  supports: (object, pkg) =>
    !!vestingScheduleEdit(pkg, object as unknown as VestingTerms).parts,
  get: object => describeVestingTerms(object as unknown as VestingTerms),
  set: (object, value) => {
    const built = buildVestingSchedule(parseParts(value))
    if ('problems' in built) {
      throw new EngineError(scheduleProblemText(built.problems[0]!))
    }
    Object.assign(object, built)
  },
}

function parseParts(value: string): SchedulePart[] {
  let parts: unknown
  try {
    parts = JSON.parse(value)
  } catch {
    throw new EngineError('Expected the schedule’s parts')
  }
  if (
    !Array.isArray(parts) ||
    !parts.every(
      t =>
        t &&
        typeof t === 'object' &&
        typeof t.portion === 'string' &&
        typeof t.length === 'number' &&
        typeof t.unit === 'string' &&
        typeof t.installments === 'number' &&
        Object.keys(t).length === 4,
    )
  ) {
    throw new EngineError('Expected the schedule’s parts')
  }
  return parts as SchedulePart[]
}

const dates: Lens[] = [
  field('board_approval_date', 'Board approval', 'date', true),
  field('stockholder_approval_date', 'Stockholder approval', 'date', true),
]

const RELATIONSHIPS = {
  FOUNDER: 'Founder',
  EMPLOYEE: 'Employee',
  EXECUTIVE: 'Executive',
  OFFICER: 'Officer',
  BOARD_MEMBER: 'Board member',
  ADVISOR: 'Advisor',
  CONSULTANT: 'Consultant',
  INVESTOR: 'Investor',
  NON_US_EMPLOYEE: 'Non-US employee',
  EX_EMPLOYEE: 'Ex-employee',
  EX_ADVISOR: 'Ex-advisor',
  EX_CONSULTANT: 'Ex-consultant',
  OTHER: 'Other',
}

const CANCELLATION_BEHAVIORS = {
  RETURN_TO_POOL: 'Return to the pool',
  RETIRE: 'Retire',
  HOLD_AS_CAPITAL_STOCK: 'Hold as capital stock',
  DEFINED_PER_PLAN_SECURITY: 'Defined per security',
}

type ContactEmails = {
  emails?: { email_type: string; email_address: string }[]
}

const refersToClass = (tx: Transaction, id: unknown) =>
  'stock_class_id' in tx && tx.stock_class_id === id

const refersToPlan = (tx: Transaction, id: string) =>
  'stock_plan_id' in tx && tx.stock_plan_id === id

const planHasHistory = (pkg: Package, plan: StockPlan) =>
  pkg.transactions.some(
    tx =>
      refersToPlan(tx, plan.id) ||
      (tx.object_type === 'TX_STOCK_CLASS_SPLIT' &&
        planIncludesClassOn(plan, tx.stock_class_id, tx.date)),
  )

const asClass = (object: Loose) => object as unknown as StockClass
const asPlan = (object: Loose) => object as unknown as StockPlan

const OBJECTS = {
  issuer: {
    collection: 'issuer',
    objectType: 'ISSUER',
    name: o => text(o['legal_name']),
    fields: [
      field('legal_name', 'Legal name', 'text'),
      field('dba', 'Doing business as', 'text', true),
      field('formation_date', 'Formed', 'date'),
      {
        ...field(
          'country_of_formation',
          'Country of formation (ISO code)',
          'text',
        ),
        problem: value =>
          /^[A-Za-z]{2}$/.test(value)
            ? undefined
            : 'Country of formation (ISO code) must be a two-letter code',
        set: (object, value) => {
          object['country_of_formation'] = value.toUpperCase()
        },
      },
      {
        ...field('subdivision_of_formation', 'State or province', 'text', true),
        get: object =>
          text(object['country_subdivision_of_formation']) ||
          text(object['country_subdivision_name_of_formation']),
        // OCF keeps a code (ISO 3166-2, e.g. DE) apart from a name for places without one.
        set: (object, value) => {
          const code = /^[A-Z0-9]{1,3}$/.test(value)
          setText(object, 'country_subdivision_of_formation', code ? value : '')
          setText(
            object,
            'country_subdivision_name_of_formation',
            code ? '' : value,
          )
        },
      },
      {
        ...field('email', 'Email', 'email', true),
        get: object =>
          (object['email'] as { email_address?: string })?.email_address ?? '',
        set: (object, value) => {
          const email = object['email'] as { email_type: string } | undefined
          if (value) {
            object['email'] = {
              email_type: email?.email_type ?? 'BUSINESS',
              email_address: value,
            }
          } else delete object['email']
        },
      },
    ],
  },
  stakeholder: {
    collection: 'stakeholders',
    objectType: 'STAKEHOLDER',
    defaults: { stakeholder_type: 'INDIVIDUAL' },
    name: o => text((o['name'] as Loose | undefined)?.['legal_name']),
    fields: [
      {
        ...field('legal_name', 'Legal name', 'text'),
        get: object =>
          text((object['name'] as Loose | undefined)?.['legal_name']),
        set: (object, value) => {
          object['name'] = { ...(object['name'] as Loose), legal_name: value }
        },
      },
      field('stakeholder_type', 'Type', 'choice', false, {
        INDIVIDUAL: 'Individual',
        INSTITUTION: 'Institution',
      }),
      field(
        'current_relationship',
        'Relationship',
        'choice',
        true,
        RELATIONSHIPS,
      ),
      {
        ...field('email', 'Email', 'email', true),
        get: object =>
          (object['contact_info'] as ContactEmails | undefined)?.emails?.[0]
            ?.email_address ?? '',
        set: (object, value) => {
          const info = {
            ...(object['contact_info'] as ContactEmails | undefined),
          }
          const rest = info.emails?.slice(1) ?? []
          const emails = value
            ? [
                {
                  email_type: info.emails?.[0]?.email_type ?? 'OTHER',
                  email_address: value,
                },
                ...rest,
              ]
            : rest
          if (emails.length) info.emails = emails
          else delete info.emails
          if (Object.keys(info).length) object['contact_info'] = info
          else delete object['contact_info']
        },
      },
      field('issuer_assigned_id', 'Your ID for them', 'text', true),
      {
        ...field('ten_percent_owner_since', '10% owner since', 'date', true),
        hint: 'Owns more than 10% of the voting power through family or entities (§424(d))',
        get: object => attributedTenPercentOwnerSince(object) ?? '',
        set: setAttributedTenPercentOwnerSince,
      },
    ],
  },
  stockClass: {
    collection: 'stockClasses',
    objectType: 'STOCK_CLASS',
    defaults: { class_type: 'COMMON', votes_per_share: '1', seniority: '1' },
    validateCandidate: checkClassApproval,
    fields: [
      field('name', 'Name', 'text'),
      field('class_type', 'Type', 'choice', false, {
        COMMON: 'Common',
        PREFERRED: 'Preferred',
      }),
      {
        ...field('default_id_prefix', 'Certificate prefix', 'text'),
        problem: (value, pkg, id) =>
          pkg.stockClasses.some(
            c => c.id !== id && c.default_id_prefix === value,
          )
            ? `Certificate prefix must be unique. Another class uses ${value}.`
            : undefined,
      },
      {
        ...field(
          'initial_shares_authorized',
          'Initial authorized shares',
          'whole',
        ),
        // A dated authorization changes capacity after the class ledger starts.
        supports: (object, pkg) =>
          !pkg.transactions.some(tx => refersToClass(tx, object['id'])),
      },
      field('votes_per_share', 'Votes per share', 'decimal'),
      field('seniority', 'Seniority', 'whole'),
      money('price_per_share', 'Price per share', true),
      money('par_value', 'Par value', true),
      field(
        'liquidation_preference_multiple',
        'Liquidation preference (×)',
        'decimal',
        true,
      ),
      {
        ...field(
          'participation_cap_multiple',
          'Participation cap (×)',
          'decimal',
          true,
        ),
        get: object =>
          participationCap(asClass(object).participation_cap_multiple)?.value ??
          '',
        problem: value =>
          participationCap(value)?.valid
            ? undefined
            : 'Participation cap (×) must be more than 0. Leave it blank for a non-participating class.',
      },
      {
        ...field('converts_to', 'Converts into', 'stockClass', true),
        // Ratio adjustments belong to the conversion target they were recorded for.
        supports: (object, pkg) => {
          const cls = asClass(object)
          return (
            (!cls.conversion_rights?.length || !!ratioConversionRight(cls)) &&
            !pkg.transactions.some(
              tx =>
                tx.object_type ===
                  'TX_STOCK_CLASS_CONVERSION_RATIO_ADJUSTMENT' &&
                tx.stock_class_id === cls.id,
            )
          )
        },
        get: object =>
          text(
            ratioConversionRight(asClass(object))?.converts_to_stock_class_id,
          ),
        problem: (value, _pkg, id) =>
          value === id ? 'Converts into must be another class' : undefined,
        set: (object, value, pkg) => {
          const right = ratioConversionRight(asClass(object))
          if (!value) {
            delete object['conversion_rights']
            return
          }
          object['conversion_rights'] = [
            right
              ? { ...right, converts_to_stock_class_id: value }
              : {
                  type: 'STOCK_CLASS_CONVERSION_RIGHT',
                  conversion_mechanism: {
                    type: 'RATIO_CONVERSION',
                    conversion_price: monetary(object, 'price_per_share') ?? {
                      amount: '0',
                      currency: packageCurrency(pkg),
                    },
                    ratio: { numerator: '1', denominator: '1' },
                    rounding_type: 'NORMAL',
                  },
                  converts_to_stock_class_id: value,
                },
          ]
        },
      },
      ...dates,
    ],
  },
  stockPlan: {
    collection: 'stockPlans',
    objectType: 'STOCK_PLAN',
    defaults: { default_cancellation_behavior: 'RETURN_TO_POOL' },
    name: o => text(o['plan_name']),
    validateCandidate: (pkg, before, after) => {
      const plan = asPlan(after)
      if (before) checkPlanDates(pkg, asPlan(before), plan)
      else validateNewPlanSplits(pkg, plan)
    },
    fields: [
      field('plan_name', 'Name', 'text'),
      {
        ...field('initial_shares_reserved', 'Initial reserved shares', 'whole'),
        // A dated pool adjustment changes reserves after the plan ledger starts.
        supports: (object, pkg) => !planHasHistory(pkg, asPlan(object)),
      },
      {
        ...field('stock_class_ids', 'Stock class', 'stockClass'),
        // A plan's class cannot reinterpret recorded grants or splits.
        supports: (object, pkg) => {
          const plan = asPlan(object)
          return (
            planStockClassIds(plan).length <= 1 && !planHasHistory(pkg, plan)
          )
        },
        get: object => planStockClassIds(asPlan(object))[0] ?? '',
        set: (object, value) => {
          object['stock_class_ids'] = [value]
          delete object['stock_class_id']
        },
      },
      {
        ...field(
          'default_cancellation_behavior',
          'Cancelled shares',
          'choice',
          true,
          CANCELLATION_BEHAVIORS,
        ),
        hint: 'What happens to shares cancelled or repurchased under the plan, unless a security sets its own',
      },
      ...dates,
    ],
  },
  vestingTerms: {
    collection: 'vestingTerms',
    objectType: 'VESTING_TERMS',
    fields: [field('name', 'Name', 'text'), schedule],
  },
  valuation: {
    collection: 'valuations',
    objectType: 'VALUATION',
    defaults: { valuation_type: '409A' },
    name: o =>
      `${text(o['valuation_type'])} valuation of ${text(o['effective_date'])}`,
    fields: [
      field('stock_class_id', 'Stock class', 'stockClass'),
      field('effective_date', 'Effective', 'date'),
      money('price_per_share', 'Price per share'),
      field('valuation_type', 'Type', 'choice', false, { '409A': '409A' }),
      field('provider', 'Provider', 'text', true),
      ...dates,
    ],
  },
} satisfies Record<string, ObjectDefinition>

const definition = (kind: ObjectKind): ObjectDefinition => OBJECTS[kind]

/** Whether text names a kind of object an admin edits. */
export const isObjectKind = (value: unknown): value is ObjectKind =>
  typeof value === 'string' && Object.hasOwn(OBJECTS, value)

/** The object of this kind and ID in the package, if present. */
export function findObject(
  pkg: Package,
  kind: ObjectKind,
  id: string,
): OcfObject | undefined {
  const { collection } = definition(kind)
  if (collection === 'issuer') {
    return pkg.issuer.id === id ? pkg.issuer : undefined
  }
  return pkg[collection].find(o => o.id === id)
}

/** What an object is called in a list or the change log. */
export function objectName(kind: ObjectKind, object: object): string {
  const o = object as Loose
  return definition(kind).name?.(o) ?? text(o['name'])
}

const lensesFor = (pkg: Package, kind: ObjectKind, object?: Loose) =>
  definition(kind).fields.filter(
    lens => !object || (lens.supports?.(object, pkg) ?? true),
  )

/** An object's form fields with their current values; without an ID, a new object's. */
export function objectFields(
  pkg: Package,
  kind: ObjectKind,
  id = kind === 'issuer' ? pkg.issuer.id : undefined,
): (ObjectField & { value: string })[] {
  const object =
    id === undefined
      ? undefined
      : (findObject(pkg, kind, id) as Loose | undefined)
  if (id !== undefined && !object) throw new EngineError(`No ${kind} ${id}`)
  return lensesFor(pkg, kind, object).map(lens => {
    const currency = lens.currency?.(object, pkg)
    return {
      key: lens.key,
      label: currency ? `${lens.label} (${currency})` : lens.label,
      type: lens.type,
      optional: lens.optional,
      ...(lens.hint && { hint: lens.hint }),
      ...(lens.choices && { choices: lens.choices }),
      value: object
        ? lens.get(object)
        : (definition(kind).defaults?.[lens.key] ?? ''),
    }
  })
}

function check(lens: Lens, value: string, pkg: Package, id?: string): void {
  checkField(lens, value)
  if (!value) return
  const problem = lens.problem?.(value, pkg, id)
  if (problem) throw new EngineError(problem)
  if (lens.choices && !Object.hasOwn(lens.choices, value)) {
    throw new EngineError(`${lens.label} must be one of its options`)
  }
  if (lens.type === 'stockClass' && !findObject(pkg, 'stockClass', value)) {
    throw new EngineError(`${lens.label} must be a stock class`)
  }
}

function checkedFieldValue(
  lens: Lens,
  value: string,
  pkg: Package,
  id: string | undefined,
  before: Loose | undefined,
): string | undefined {
  const normalized = value.trim()
  if (before && normalized === lens.get(before)) return undefined
  check(lens, normalized, pkg, id)
  return normalized
}

/** A changed field's validation error, excluding whole-object checks. */
export function objectFieldProblem(
  pkg: Package,
  kind: ObjectKind,
  key: string,
  value: string,
  id?: string,
): string | undefined {
  const lens = definition(kind).fields.find(lens => lens.key === key)
  if (!lens) return undefined
  const before =
    id === undefined
      ? undefined
      : (findObject(pkg, kind, id) as Loose | undefined)
  try {
    checkedFieldValue(lens, value, pkg, id, before)
  } catch (error) {
    if (error instanceof EngineError) return error.message
    throw error
  }
}

function checkClassApproval(
  pkg: Package,
  before: Loose | undefined,
  candidate: Loose,
): void {
  const approval = text(candidate['board_approval_date'])
  if (!approval || approval === before?.['board_approval_date']) return
  if (
    pkg.transactions.some(
      tx => refersToClass(tx, candidate['id']) && tx.date < approval,
    )
  ) {
    throw new EngineError(
      'Board approval cannot follow a transaction on the class',
    )
  }
}

function checkPlanDates(
  pkg: Package,
  before: StockPlan,
  plan: StockPlan,
): void {
  const approval = plan.board_approval_date
  const classIds = planStockClassIds(plan)
  const oldClassIds = planStockClassIds(before)
  if (
    approval === before.board_approval_date &&
    classIds.length === oldClassIds.length &&
    classIds.every((id, i) => id === oldClassIds[i])
  )
    return
  for (const tx of pkg.transactions) {
    if (
      tx.object_type === 'TX_STOCK_CLASS_SPLIT' &&
      planIncludesClassOn(before, tx.stock_class_id, tx.date) !==
        planIncludesClassOn(plan, tx.stock_class_id, tx.date)
    ) {
      throw new EngineError(
        'This edit would change which splits apply to the plan',
      )
    }
    if (refersToPlan(tx, plan.id) && approval && tx.date < approval) {
      throw new EngineError(
        'Board approval cannot follow a transaction on the plan',
      )
    }
  }
}

/**
 * The package with one object added or edited, and what changed. An issuer is added only to
 * `NO_COMPANY`.
 * The caller validates OCF and folds the result.
 */
export function saveObject(
  pkg: Package,
  kind: ObjectKind,
  id: string,
  values: Record<string, string>,
): {
  package: Package
  before?: object
  after: object
  changes: FieldChange[]
} {
  const before = findObject(pkg, kind, id) as Loose | undefined
  if (kind === 'issuer' && !before && pkg !== NO_COMPANY) {
    throw new EngineError(`No issuer ${id}`)
  }
  const lenses = lensesFor(pkg, kind, before)
  for (const key of Object.keys(values)) {
    if (!lenses.some(lens => lens.key === key)) {
      throw new EngineError(`${key} can't be set here`)
    }
  }
  const draft: Loose = before
    ? JSON.parse(JSON.stringify(before))
    : { id, object_type: definition(kind).objectType }
  for (const lens of lenses) {
    if (before && !Object.hasOwn(values, lens.key)) continue
    const value = checkedFieldValue(
      lens,
      values[lens.key] ?? '',
      pkg,
      id,
      before,
    )
    if (value !== undefined) lens.set(draft, value, pkg)
  }
  const changes = changedFields(lenses, before, draft)
  if (before && !changes.length) throw new EngineError('Nothing changed')
  const after =
    kind === 'vestingTerms'
      ? {
          ...draft,
          description: describeVestingTerms(draft as unknown as VestingTerms),
        }
      : draft
  const next = replaceObject(pkg, kind, after)
  definition(kind).validateCandidate?.(next, before, after)
  return {
    package: next,
    ...(before && { before }),
    after,
    changes,
  }
}

function replaceObject(pkg: Package, kind: ObjectKind, object: Loose): Package {
  const { collection } = definition(kind)
  if (collection === 'issuer')
    return { ...pkg, issuer: object as unknown as Package['issuer'] }
  const list = pkg[collection]
  const index = list.findIndex(o => o.id === object['id'])
  const next =
    index < 0
      ? [...list, object]
      : list.map((o, i) => (i === index ? object : o))
  return { ...pkg, [collection]: next } as Package
}
