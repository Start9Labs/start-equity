import type {
  ConvertibleIssuance,
  EquityCompensationIssuance,
  Monetary,
  Numeric,
  Stakeholder,
  StakeholderRelationshipType,
  StakeholderType,
  StockIssuance,
  VestingStart,
  VestingTerms,
} from '../ocf/index.ts'
import type { Package } from '../package.ts'

/**
 * Example Robotics, Inc. — a synthetic company whose history covers the cases the
 * ledger has to get right: SAFEs at two caps converting at a priced round into
 * per-cap preferred classes, founders' stock and options on a cliff schedule, an
 * RSA on bespoke tranches, a secondary sale, and two departures. Every name,
 * number and date is invented.
 */

const usd = (amount: Numeric): Monetary => ({ amount, currency: 'USD' })

const monthly = (
  id: string,
  occurrences: number,
  relative_to_condition_id: string,
  numerator: string,
  denominator: string,
) => ({
  id,
  portion: { numerator, denominator },
  trigger: {
    type: 'VESTING_SCHEDULE_RELATIVE' as const,
    period: {
      length: 1,
      type: 'MONTHS' as const,
      occurrences,
      day_of_month: 'VESTING_START_DAY_OR_LAST_DAY_OF_MONTH' as const,
    },
    relative_to_condition_id,
  },
  next_condition_ids: [],
})

const fourYearOneYearCliff: VestingTerms = {
  id: 'vt-4y-1y',
  object_type: 'VESTING_TERMS',
  name: '4 years, 1 year cliff',
  description:
    '1/4 vests on the first anniversary of the vesting start, then 1/48 monthly.',
  allocation_type: 'CUMULATIVE_ROUNDING',
  vesting_conditions: [
    {
      id: 'start',
      quantity: '0',
      trigger: { type: 'VESTING_START_DATE' },
      next_condition_ids: ['cliff'],
    },
    {
      id: 'cliff',
      portion: { numerator: '12', denominator: '48' },
      trigger: {
        type: 'VESTING_SCHEDULE_RELATIVE',
        period: {
          length: 12,
          type: 'MONTHS',
          occurrences: 1,
          day_of_month: 'VESTING_START_DAY_OR_LAST_DAY_OF_MONTH',
        },
        relative_to_condition_id: 'start',
      },
      next_condition_ids: ['monthly'],
    },
    monthly('monthly', 36, 'cliff', '1', '48'),
  ],
}

const twoYearsMonthly: VestingTerms = {
  id: 'vt-2y-monthly',
  object_type: 'VESTING_TERMS',
  name: '2 years monthly',
  description: '1/24 vests monthly from the vesting start, no cliff.',
  allocation_type: 'CUMULATIVE_ROUNDING',
  vesting_conditions: [
    {
      id: 'start',
      quantity: '0',
      trigger: { type: 'VESTING_START_DATE' },
      next_condition_ids: ['monthly'],
    },
    monthly('monthly', 24, 'start', '1', '24'),
  ],
}

const stock = (
  security_id: string,
  date: string,
  stakeholder_id: string,
  stock_class_id: string,
  quantity: Numeric,
  price: Numeric,
  rest: Partial<StockIssuance> = {},
): StockIssuance => ({
  id: `tx-${security_id}`,
  object_type: 'TX_STOCK_ISSUANCE',
  security_id,
  custom_id: security_id.replace('sec-', '').toUpperCase(),
  date,
  stakeholder_id,
  stock_class_id,
  quantity,
  share_price: usd(price),
  security_law_exemptions: [],
  stock_legend_ids: [],
  ...rest,
})

const option = (
  security_id: string,
  date: string,
  stakeholder_id: string,
  option_grant_type: 'ISO' | 'NSO',
  quantity: Numeric,
  rest: Partial<EquityCompensationIssuance> = {},
): EquityCompensationIssuance => ({
  id: `tx-${security_id}`,
  object_type: 'TX_EQUITY_COMPENSATION_ISSUANCE',
  security_id,
  custom_id: security_id.replace('sec-', '').toUpperCase(),
  date,
  stakeholder_id,
  stock_plan_id: 'plan-2023',
  stock_class_id: 'cls-common',
  compensation_type: option_grant_type === 'ISO' ? 'OPTION_ISO' : 'OPTION_NSO',
  option_grant_type,
  quantity,
  exercise_price: usd('0.10'),
  expiration_date: date.replace(/^(\d{4})/, (_, y) => String(Number(y) + 10)),
  termination_exercise_windows: [
    { reason: 'VOLUNTARY_OTHER', period: 90, period_type: 'DAYS' },
    { reason: 'INVOLUNTARY_OTHER', period: 90, period_type: 'DAYS' },
    { reason: 'INVOLUNTARY_WITH_CAUSE', period: 0, period_type: 'DAYS' },
  ],
  security_law_exemptions: [],
  ...rest,
})

const safe = (
  security_id: string,
  date: string,
  stakeholder_id: string,
  amount: Numeric,
  cap: Numeric,
): ConvertibleIssuance => ({
  id: `tx-${security_id}`,
  object_type: 'TX_CONVERTIBLE_ISSUANCE',
  security_id,
  custom_id: security_id.replace('sec-', '').toUpperCase(),
  date,
  stakeholder_id,
  convertible_type: 'SAFE',
  investment_amount: usd(amount),
  seniority: 1,
  security_law_exemptions: [],
  conversion_triggers: [
    {
      type: 'AUTOMATIC_ON_CONDITION',
      trigger_id: `${security_id}-equity-financing`,
      nickname: 'Equity financing',
      trigger_condition:
        'A bona fide transaction with the principal purpose of raising capital, in which the company issues and sells preferred stock at a fixed valuation.',
      conversion_right: {
        type: 'CONVERTIBLE_CONVERSION_RIGHT',
        conversion_mechanism: {
          type: 'SAFE_CONVERSION',
          conversion_timing: 'POST_MONEY',
          conversion_mfn: false,
          conversion_valuation_cap: usd(cap),
        },
        converts_to_future_round: true,
      },
    },
  ],
})

const stakeholder = (
  id: string,
  legal_name: string,
  stakeholder_type: StakeholderType,
  current_relationship: StakeholderRelationshipType,
): Stakeholder => ({
  id,
  object_type: 'STAKEHOLDER',
  name: { legal_name },
  stakeholder_type,
  current_relationship,
})

const vestingStart = (security_id: string, date: string): VestingStart => ({
  id: `tx-${security_id}-vesting-start`,
  object_type: 'TX_VESTING_START',
  security_id,
  date,
  vesting_condition_id: 'start',
})

const preferred = (
  id: string,
  name: string,
  default_id_prefix: string,
  initial_shares_authorized: Numeric,
  price: Numeric,
) => ({
  id,
  object_type: 'STOCK_CLASS' as const,
  name,
  class_type: 'PREFERRED' as const,
  default_id_prefix,
  initial_shares_authorized,
  board_approval_date: '2024-06-01',
  stockholder_approval_date: '2024-06-01',
  votes_per_share: '1',
  par_value: usd('0.0001'),
  price_per_share: usd(price),
  seniority: '2',
  liquidation_preference_multiple: '1',
  participation_cap_multiple: '0',
  conversion_rights: [
    {
      type: 'STOCK_CLASS_CONVERSION_RIGHT' as const,
      conversion_mechanism: {
        type: 'RATIO_CONVERSION' as const,
        conversion_price: usd(price),
        ratio: { numerator: '1', denominator: '1' },
        rounding_type: 'NORMAL' as const,
      },
      converts_to_stock_class_id: 'cls-common',
    },
  ],
})

export const referenceCompany: Package = {
  issuer: {
    id: 'issuer',
    object_type: 'ISSUER',
    legal_name: 'Example Robotics, Inc.',
    formation_date: '2023-01-10',
    country_of_formation: 'US',
    country_subdivision_of_formation: 'DE',
    initial_shares_authorized: '12812500',
    tax_ids: [],
  },
  stakeholders: [
    stakeholder('sh-ada', 'Ada Chen', 'INDIVIDUAL', 'FOUNDER'),
    stakeholder('sh-ben', 'Ben Okafor', 'INDIVIDUAL', 'FOUNDER'),
    stakeholder('sh-cleo', 'Cleo Marsh', 'INDIVIDUAL', 'EX_EMPLOYEE'),
    stakeholder('sh-dev', 'Dev Patel', 'INDIVIDUAL', 'EMPLOYEE'),
    stakeholder('sh-eve', 'Eve Novak', 'INDIVIDUAL', 'EX_ADVISOR'),
    stakeholder('sh-fern', 'Fern Capital LP', 'INSTITUTION', 'INVESTOR'),
    stakeholder('sh-gale', 'Gale Ventures LLC', 'INSTITUTION', 'INVESTOR'),
    stakeholder(
      'sh-halo',
      'Halo Partners Fund I, L.P.',
      'INSTITUTION',
      'INVESTOR',
    ),
    stakeholder('sh-ira', 'Ira Stone', 'INDIVIDUAL', 'INVESTOR'),
  ],
  stockClasses: [
    {
      id: 'cls-common',
      object_type: 'STOCK_CLASS',
      name: 'Common Stock',
      class_type: 'COMMON',
      default_id_prefix: 'CS-',
      initial_shares_authorized: '10000000',
      board_approval_date: '2023-01-10',
      votes_per_share: '1',
      par_value: usd('0.0001'),
      seniority: '1',
    },
    preferred(
      'cls-seed',
      'Series Seed Preferred Stock',
      'PS-',
      '1500000',
      '1.00',
    ),
    preferred(
      'cls-seed-1',
      'Series Seed-1 Preferred Stock',
      'PS1-',
      '1000000',
      '0.50',
    ),
    preferred(
      'cls-seed-2',
      'Series Seed-2 Preferred Stock',
      'PS2-',
      '312500',
      '0.80',
    ),
  ],
  stockPlans: [
    {
      id: 'plan-2023',
      object_type: 'STOCK_PLAN',
      plan_name: '2023 Equity Incentive Plan',
      board_approval_date: '2023-03-01',
      stockholder_approval_date: '2023-03-01',
      initial_shares_reserved: '1500000',
      default_cancellation_behavior: 'RETURN_TO_POOL',
      stock_class_ids: ['cls-common'],
    },
  ],
  vestingTerms: [fourYearOneYearCliff, twoYearsMonthly],
  valuations: [
    {
      id: 'val-2023',
      object_type: 'VALUATION',
      provider: 'Example Valuation Partners',
      valuation_type: '409A',
      stock_class_id: 'cls-common',
      price_per_share: usd('0.10'),
      effective_date: '2023-03-15',
      board_approval_date: '2023-03-20',
    },
    {
      id: 'val-2024',
      object_type: 'VALUATION',
      provider: 'Example Valuation Partners',
      valuation_type: '409A',
      stock_class_id: 'cls-common',
      price_per_share: usd('0.35'),
      effective_date: '2024-07-15',
      board_approval_date: '2024-07-20',
    },
  ],
  stockLegendTemplates: [],
  financings: [
    {
      id: 'fin-seed',
      object_type: 'FINANCING',
      name: 'Series Seed',
      date: '2024-06-01',
      issuance_ids: ['tx-sec-ps-1', 'tx-sec-ps1-1', 'tx-sec-ps2-1'],
    },
  ],
  documents: [],
  transactions: [
    // Founders' stock on a four-year schedule with a one-year cliff.
    stock(
      'sec-cs-1',
      '2023-01-15',
      'sh-ada',
      'cls-common',
      '4000000',
      '0.0001',
      {
        issuance_type: 'FOUNDERS_STOCK',
        vesting_terms_id: 'vt-4y-1y',
      },
    ),
    vestingStart('sec-cs-1', '2023-01-15'),
    stock(
      'sec-cs-2',
      '2023-01-15',
      'sh-ben',
      'cls-common',
      '4000000',
      '0.0001',
      {
        issuance_type: 'FOUNDERS_STOCK',
        vesting_terms_id: 'vt-4y-1y',
      },
    ),
    vestingStart('sec-cs-2', '2023-01-15'),

    // An RSA from the plan on bespoke semi-annual tranches.
    stock(
      'sec-cs-3',
      '2023-04-01',
      'sh-cleo',
      'cls-common',
      '100000',
      '0.001',
      {
        issuance_type: 'RSA',
        stock_plan_id: 'plan-2023',
        vestings: [
          { date: '2023-10-01', amount: '25000' },
          { date: '2024-04-01', amount: '25000' },
          { date: '2024-10-01', amount: '25000' },
          { date: '2025-04-01', amount: '25000' },
        ],
      },
    ),

    // Two post-money SAFEs at different caps.
    safe('sec-safe-1', '2023-06-01', 'sh-fern', '500000', '5000000'),
    option('sec-opt-1', '2023-07-01', 'sh-dev', 'ISO', '120000', {
      vesting_terms_id: 'vt-4y-1y',
    }),
    vestingStart('sec-opt-1', '2023-07-01'),
    safe('sec-safe-2', '2023-09-15', 'sh-gale', '250000', '8000000'),
    option('sec-opt-2', '2023-10-01', 'sh-eve', 'NSO', '48000', {
      vesting_terms_id: 'vt-2y-monthly',
    }),
    vestingStart('sec-opt-2', '2023-10-01'),

    // The Series Seed: new money at $1.00, each SAFE converting at its own cap price.
    stock('sec-ps-1', '2024-06-01', 'sh-halo', 'cls-seed', '1500000', '1.00'),
    {
      id: 'tx-sec-safe-1-conversion',
      object_type: 'TX_CONVERTIBLE_CONVERSION',
      security_id: 'sec-safe-1',
      date: '2024-06-01',
      trigger_id: 'sec-safe-1-equity-financing',
      reason_text:
        'Converted in the Series Seed financing at the $5,000,000 post-money cap.',
      quantity_converted: '500000',
      resulting_security_ids: ['sec-ps1-1'],
    },
    stock(
      'sec-ps1-1',
      '2024-06-01',
      'sh-fern',
      'cls-seed-1',
      '1000000',
      '0.50',
    ),
    {
      id: 'tx-sec-safe-2-conversion',
      object_type: 'TX_CONVERTIBLE_CONVERSION',
      security_id: 'sec-safe-2',
      date: '2024-06-01',
      trigger_id: 'sec-safe-2-equity-financing',
      reason_text:
        'Converted in the Series Seed financing at the $8,000,000 post-money cap.',
      quantity_converted: '250000',
      resulting_security_ids: ['sec-ps2-1'],
    },
    stock('sec-ps2-1', '2024-06-01', 'sh-gale', 'cls-seed-2', '312500', '0.80'),

    // A secondary: a founder sells 50,000 shares; the balance carries her vesting.
    {
      id: 'tx-sec-cs-1-transfer',
      object_type: 'TX_STOCK_TRANSFER',
      security_id: 'sec-cs-1',
      date: '2024-09-01',
      quantity: '50000',
      consideration_text: '$50,000.00 in cash',
      resulting_security_ids: ['sec-cs-4'],
      balance_security_id: 'sec-cs-5',
    },
    stock('sec-cs-4', '2024-09-01', 'sh-ira', 'cls-common', '50000', '1.00'),
    stock(
      'sec-cs-5',
      '2024-09-01',
      'sh-ada',
      'cls-common',
      '3950000',
      '0.0001',
      {
        issuance_type: 'FOUNDERS_STOCK',
        vesting_terms_id: 'vt-4y-1y',
      },
    ),
    vestingStart('sec-cs-5', '2023-01-15'),

    // An employee leaves: the unvested RSA shares are repurchased at cost.
    {
      id: 'tx-sec-cs-3-repurchase',
      object_type: 'TX_STOCK_REPURCHASE',
      security_id: 'sec-cs-3',
      date: '2025-02-28',
      quantity: '25000',
      price: usd('0.001'),
      consideration_text: '$25.00, the original purchase price',
      balance_security_id: 'sec-cs-6',
    },
    {
      id: 'tx-sec-cs-3-return',
      object_type: 'TX_STOCK_PLAN_RETURN_TO_POOL',
      security_id: 'sec-cs-3',
      date: '2025-02-28',
      quantity: '25000',
      stock_plan_id: 'plan-2023',
      reason_text: 'Repurchased plan shares return to the pool.',
    },
    stock('sec-cs-6', '2025-02-28', 'sh-cleo', 'cls-common', '75000', '0.001', {
      issuance_type: 'RSA',
      stock_plan_id: 'plan-2023',
    }),

    // An advisor's service ends: unvested options cancelled, vested ones exercised in the window.
    {
      id: 'tx-sec-opt-2-cancellation',
      object_type: 'TX_EQUITY_COMPENSATION_CANCELLATION',
      security_id: 'sec-opt-2',
      date: '2025-03-31',
      quantity: '14000',
      reason_text: 'Unvested at the end of the advisory relationship.',
      balance_security_id: 'sec-opt-3',
    },
    {
      id: 'tx-sec-opt-2-return',
      object_type: 'TX_STOCK_PLAN_RETURN_TO_POOL',
      security_id: 'sec-opt-2',
      date: '2025-03-31',
      quantity: '14000',
      stock_plan_id: 'plan-2023',
      reason_text: 'Cancelled options return to the pool.',
    },
    option('sec-opt-3', '2025-03-31', 'sh-eve', 'NSO', '34000'),
    {
      id: 'tx-sec-opt-3-exercise',
      object_type: 'TX_EQUITY_COMPENSATION_EXERCISE',
      security_id: 'sec-opt-3',
      date: '2025-06-15',
      quantity: '34000',
      consideration_text: '$3,400.00 in cash',
      resulting_security_ids: ['sec-cs-7'],
    },
    stock('sec-cs-7', '2025-06-15', 'sh-eve', 'cls-common', '34000', '0.10', {
      stock_plan_id: 'plan-2023',
    }),
  ],
}
