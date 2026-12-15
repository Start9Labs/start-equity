import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { dec } from './decimal.ts'
import { referenceCompany } from './fixture/reference-company.ts'
import type {
  ConvertibleIssuance,
  NoteConversionMechanism,
  StockIssuance,
} from './ocf/index.ts'
import { EngineError, type Package } from './package.ts'
import {
  emptyRoundModel,
  isRoundModel,
  noteInterest,
  proForma,
  type RoundModel,
} from './round.ts'

const refuses = (run: () => unknown, message: RegExp) =>
  assert.throws(
    run,
    (e: unknown) => e instanceof EngineError && message.test(e.message),
  )

const usd = (amount: string) => ({ amount, currency: 'USD' })

const founder = (id: string, holder: string): StockIssuance => ({
  id: `tx-${id}`,
  object_type: 'TX_STOCK_ISSUANCE',
  security_id: id,
  custom_id: id.toUpperCase(),
  date: '2023-01-15',
  stakeholder_id: holder,
  stock_class_id: 'cls-common',
  quantity: '4000000',
  share_price: usd('0.0001'),
  security_law_exemptions: [],
  stock_legend_ids: [],
})

const safe = (
  id: string,
  holder: string,
  amount: string,
  mechanism: Partial<
    Extract<
      ConvertibleIssuance['conversion_triggers'][number]['conversion_right']['conversion_mechanism'],
      { type: 'SAFE_CONVERSION' }
    >
  >,
): ConvertibleIssuance => ({
  id: `tx-${id}`,
  object_type: 'TX_CONVERTIBLE_ISSUANCE',
  security_id: id,
  custom_id: id.toUpperCase(),
  date: '2024-01-01',
  stakeholder_id: holder,
  convertible_type: 'SAFE',
  investment_amount: usd(amount),
  seniority: 1,
  security_law_exemptions: [],
  conversion_triggers: [
    {
      type: 'AUTOMATIC_ON_CONDITION',
      trigger_id: `${id}-financing`,
      trigger_condition: 'An equity financing.',
      conversion_right: {
        type: 'CONVERTIBLE_CONVERSION_RIGHT',
        conversion_mechanism: {
          type: 'SAFE_CONVERSION',
          conversion_timing: 'POST_MONEY',
          conversion_mfn: false,
          ...mechanism,
        },
        converts_to_future_round: true,
      },
    },
  ],
})

/** Two founders with 4,000,000 common each, and an optional empty pool. */
const company = (
  extra: ConvertibleIssuance[] = [],
  reserve?: string,
): Package => ({
  ...referenceCompany,
  financings: [],
  stockPlans: reserve
    ? [{ ...referenceCompany.stockPlans[0]!, initial_shares_reserved: reserve }]
    : [],
  transactions: [
    founder('cs-1', 'sh-ada'),
    founder('cs-2', 'sh-ben'),
    ...extra,
  ],
})

const model = (fields: Partial<RoundModel>): RoundModel => ({
  date: '2025-01-01',
  currency: 'USD',
  preMoneyValuation: '8000000',
  newMoney: '2000000',
  investors: [],
  pool: null,
  convertiblesIn: 'PRE_MONEY',
  convertibles: [],
  ...fields,
})

const fixed = (value: { toFixed(): string }) => value.toFixed()

describe('a priced round pro forma', () => {
  test('new money buys at the pre-money valuation over fully diluted shares', () => {
    const result = proForma(
      company(),
      model({
        investors: [
          { stakeholderId: 'sh-halo', amount: '1500000' },
          { name: 'Angel', amount: '250000' },
        ],
      }),
    )
    assert.equal(fixed(result.price), '1')
    assert.deepEqual(
      result.purchases.map(p => [p.stakeholderId ?? p.name, fixed(p.shares)]),
      [
        ['sh-halo', '1500000'],
        ['Angel', '250000'],
        ['Other new investors', '250000'],
      ],
    )
    assert.equal(fixed(result.postMoneyShares), '10000000')
    assert.equal(fixed(result.postMoneyValuation), '10000000')
    assert.equal(
      fixed(result.rows.reduce((t, r) => t.plus(r.after), dec(0))),
      '10000000',
    )
    const halo = result.rows.find(r => r.stakeholderId === 'sh-halo')!
    assert.equal(fixed(halo.afterShare), '0.15')
  })

  test('a post-money SAFE owns its amount over its cap of the capitalization that includes it', () => {
    const pkg = company([
      safe('safe-1', 'sh-fern', '1000000', {
        conversion_valuation_cap: usd('10000000'),
      }),
    ])
    const result = proForma(
      pkg,
      model({ preMoneyValuation: '16000000', newMoney: '4000000' }),
    )
    // S = 0.1 (8,000,000 + S); the price is 16,000,000 / (8,000,000 + S) = 1.8.
    assert.equal(fixed(result.price), '1.8')
    const [conversion] = result.conversions
    assert.equal(conversion!.basis, 'CAP')
    assert.equal(fixed(conversion!.price), '1.1250001125')
    assert.equal(fixed(conversion!.shares), '888888')
    assert.equal(conversion!.triggerId, 'safe-1-financing')
    assert.equal(fixed(result.newMoneyShares), '2222222')
    assert.equal(fixed(result.postMoneyShares), '11111110')
  })

  test('the price excludes converting shares when they dilute the new money too', () => {
    const pkg = company([
      safe('safe-1', 'sh-fern', '1000000', {
        conversion_valuation_cap: usd('10000000'),
      }),
    ])
    const result = proForma(
      pkg,
      model({
        preMoneyValuation: '16000000',
        newMoney: '4000000',
        convertiblesIn: 'POST_MONEY',
      }),
    )
    assert.equal(fixed(result.price), '2')
    assert.equal(fixed(result.conversions[0]!.shares), '888888')
    assert.equal(fixed(result.newMoneyShares), '2000000')
    assert.equal(fixed(result.preMoneyShares), '8000000')
  })

  test('a discount beats a cap above the round', () => {
    const pkg = company([
      safe('safe-1', 'sh-fern', '1000000', {
        conversion_valuation_cap: usd('100000000'),
        conversion_discount: '0.2',
      }),
    ])
    const result = proForma(
      pkg,
      model({ preMoneyValuation: '16000000', newMoney: '0' }),
    )
    // 16,000,000 q = 8,000,000 + 1,250,000 q: 1.84375, rounded down.
    assert.equal(fixed(result.price), '1.8437')
    const [conversion] = result.conversions
    assert.equal(conversion!.basis, 'DISCOUNT')
    assert.equal(fixed(conversion!.price), '1.47496')
    assert.equal(fixed(conversion!.shares), '677984')
  })

  test('a pre-money SAFE divides its cap by the capitalization without SAFEs', () => {
    const pkg = company([
      safe('safe-1', 'sh-fern', '1000000', {
        conversion_timing: 'PRE_MONEY',
        conversion_valuation_cap: usd('8000000'),
      }),
    ])
    const result = proForma(pkg, model({ preMoneyValuation: '16000000' }))
    assert.equal(fixed(result.conversions[0]!.price), '1')
    assert.equal(fixed(result.conversions[0]!.shares), '1000000')
    assert.equal(fixed(result.price), '1.7777')
  })

  test('an uncapped SAFE converts at the round price', () => {
    const pkg = company([safe('safe-1', 'sh-fern', '1000000', {})])
    const result = proForma(pkg, model({ preMoneyValuation: '9000000' }))
    // 9,000,000 q = 8,000,000 + 1,000,000 q.
    assert.equal(fixed(result.price), '1')
    assert.equal(result.conversions[0]!.basis, 'ROUND')
    assert.equal(fixed(result.conversions[0]!.shares), '1000000')
  })

  test('the pool grows in the pre-money to meet its post-money target', () => {
    const result = proForma(
      company([], '1000000'),
      model({
        preMoneyValuation: '9000000',
        newMoney: '1000000',
        pool: { planId: 'plan-2023', target: '20', promised: '' },
      }),
    )
    // 9,000,000 q = 9,000,000 + (2,000,000 q - 1,000,000): q = 8/7.
    assert.equal(fixed(result.price), '0.875')
    assert.equal(fixed(result.newMoneyShares), '1142857')
    assert.equal(fixed(result.poolIncrease), '1285715')
    assert.equal(fixed(result.postMoneyShares), '11428572')
    assert.ok(result.poolShare.gte('0.2'))
    assert.ok(
      result.poolShare.lt(dec('0.2').plus(dec(1).div(result.postMoneyShares))),
    )
    const pool = result.rows.find(r => r.pool)!
    assert.equal(fixed(pool.after), '2285715')
  })

  test('a pool already above its target does not grow', () => {
    const result = proForma(
      company([], '5000000'),
      model({ pool: { planId: 'plan-2023', target: '10', promised: '' } }),
    )
    assert.equal(fixed(result.poolIncrease), '0')
  })

  test('the target uses only the selected plan while dilution counts both plans', () => {
    const pkg = company([], '1000000')
    pkg.stockPlans.push({
      ...pkg.stockPlans[0]!,
      id: 'second-plan',
      initial_shares_reserved: '4000000',
    })
    const run = (planId: string) =>
      proForma(
        pkg,
        model({
          preMoneyValuation: '13000000',
          newMoney: '0',
          pool: { planId, target: '20', promised: '' },
        }),
      )
    const small = run('plan-2023')
    assert.equal(fixed(small.poolAfter), '3000000')
    assert.equal(fixed(small.poolIncrease), '2000000')
    assert.equal(fixed(small.poolShare), '0.2')
    assert.equal(fixed(small.rows.find(r => r.pool)!.after), '7000000')
    assert.equal(fixed(run('second-plan').poolIncrease), '0')
  })

  test('a cap divides the capitalization of the shares the rounded price allocates', () => {
    const base = company([
      safe('safe-1', 'sh-fern', '50000', {
        conversion_valuation_cap: usd('800000'),
        capitalization_definition_rules: {
          include_outstanding_shares: false,
          include_outstanding_options: false,
          include_outstanding_unissued_options: false,
          include_this_security: false,
          include_other_converting_securities: false,
          include_option_pool_topup_for_promised_options: false,
          include_additional_option_pool_topup: false,
          include_new_money: true,
        },
      }),
    ])
    const pkg = {
      ...base,
      transactions: base.transactions.map(tx =>
        tx.object_type === 'TX_STOCK_ISSUANCE'
          ? { ...tx, quantity: '4000000000' }
          : tx,
      ),
    }
    const result = proForma(
      pkg,
      model({
        preMoneyValuation: '1520000',
        newMoney: '1000000',
        convertiblesIn: 'POST_MONEY',
      }),
    )
    // 1,520,000 / 8,000,000,000 = 0.00019, rounded down to 0.0001.
    assert.equal(fixed(result.price), '0.0001')
    assert.equal(fixed(result.newMoneyShares), '10000000000')
    const [conversion] = result.conversions
    assert.equal(fixed(conversion!.capitalization!), '10000000000')
    assert.equal(fixed(conversion!.price), '0.00008')
    assert.equal(conversion!.basis, 'CAP')
    assert.equal(fixed(conversion!.shares), '625000000')
  })

  test('rejects a cap whose price rounds to zero rather than allocating infinite shares', () => {
    const pkg = company(
      [
        safe('safe-1', 'sh-fern', '1', {
          conversion_valuation_cap: usd('0.0001'),
          capitalization_definition_rules: {
            include_outstanding_shares: true,
            include_outstanding_options: false,
            include_outstanding_unissued_options: false,
            include_this_security: false,
            include_other_converting_securities: false,
            include_option_pool_topup_for_promised_options: false,
            include_additional_option_pool_topup: false,
            include_new_money: false,
          },
        }),
      ],
      '1000000',
    )
    refuses(
      () =>
        proForma(
          pkg,
          model({
            newMoney: '0',
            convertiblesIn: 'POST_MONEY',
            pool: { planId: 'plan-2023', target: '10', promised: '' },
          }),
        ),
      /SAFE-1's conversion price rounds to nothing/,
    )
  })

  test('does not top up an adequate pool even when a dilutive settlement also exists', () => {
    const pkg = company(
      [
        safe('safe-1', 'sh-fern', '1000000', {
          conversion_timing: 'PRE_MONEY',
          conversion_valuation_cap: usd('500000'),
          capitalization_definition_rules: {
            include_outstanding_shares: true,
            include_outstanding_options: false,
            include_outstanding_unissued_options: false,
            include_this_security: false,
            include_other_converting_securities: false,
            include_option_pool_topup_for_promised_options: false,
            include_additional_option_pool_topup: true,
            include_new_money: false,
          },
        }),
      ],
      '16000000',
    )
    const result = proForma(
      pkg,
      model({
        preMoneyValuation: '20000000',
        newMoney: '0',
        pool: { planId: 'plan-2023', target: '37.5', promised: '' },
      }),
    )
    assert.equal(fixed(result.poolIncrease), '0')
    assert.equal(fixed(result.conversionShares), '16000000')
    assert.equal(fixed(result.poolShare), '0.4')
  })

  test('rounds the total pool increase up when the promised shortfall is fractional', () => {
    const result = proForma(
      company([], '1000000.5'),
      model({
        newMoney: '0',
        pool: { planId: 'plan-2023', target: '0', promised: '1000001' },
      }),
    )
    assert.equal(fixed(result.poolIncrease), '1')
    assert.equal(fixed(result.poolAfter), '1000001.5')
  })

  test('does not round away a need for one more available pool share', () => {
    const result = proForma(
      company([], '8000000'),
      model({
        newMoney: '0',
        pool: {
          planId: 'plan-2023',
          target: '50.0000000000000000000000000001',
          promised: '',
        },
      }),
    )
    assert.equal(fixed(result.poolIncrease), '1')
    assert.ok(result.poolShare.gt('0.5'))
  })

  test('assesses capitalization after a top-up repairs an imported pool shortfall', () => {
    const pkg = company(
      [
        safe('safe-1', 'sh-fern', '100000', {
          conversion_valuation_cap: usd('8000000'),
          capitalization_definition_rules: {
            include_outstanding_shares: false,
            include_outstanding_options: false,
            include_outstanding_unissued_options: true,
            include_this_security: false,
            include_other_converting_securities: false,
            include_option_pool_topup_for_promised_options: true,
            include_additional_option_pool_topup: true,
            include_new_money: false,
          },
        }),
      ],
      '0',
    )
    pkg.transactions.push(
      ...referenceCompany.transactions.filter(
        tx => 'security_id' in tx && tx.security_id === 'sec-opt-1',
      ),
    )
    const result = proForma(
      pkg,
      model({
        newMoney: '0',
        pool: { planId: 'plan-2023', target: '10', promised: '' },
      }),
    )
    assert.equal(fixed(result.poolBefore), '-120000')
    assert.ok(result.poolShare.gte('0.1'))
    assert.equal(
      fixed(result.conversions[0]!.capitalization!),
      fixed(result.poolAfter),
    )
  })

  test('promised options are not available for the target', () => {
    const plain = proForma(
      company([], '1000000'),
      model({ pool: { planId: 'plan-2023', target: '10', promised: '' } }),
    )
    const promised = proForma(
      company([], '1000000'),
      model({
        pool: { planId: 'plan-2023', target: '10', promised: '500000' },
      }),
    )
    assert.ok(promised.poolIncrease.gt(plain.poolIncrease))
    assert.ok(promised.poolShare.gte('0.1'))
  })

  test('overrides change or exclude a recorded convertible', () => {
    const pkg = company([
      safe('safe-1', 'sh-fern', '1000000', { conversion_mfn: true }),
      safe('safe-2', 'sh-gale', '500000', {}),
    ])
    const result = proForma(
      pkg,
      model({
        preMoneyValuation: '16000000',
        convertibles: [
          { securityId: 'safe-1', include: true, cap: '10000000' },
          { securityId: 'safe-2', include: false },
          {
            name: 'Bridge',
            include: true,
            terms: 'POST_MONEY_SAFE',
            amount: '100000',
          },
        ],
      }),
    )
    assert.deepEqual(
      result.conversions.map(c => [c.name, c.mfn, c.basis]),
      [
        ['SAFE-1', true, 'CAP'],
        ['Bridge', false, 'ROUND'],
      ],
    )
    assert.ok(result.rows.some(r => r.name === 'Bridge'))
  })

  test('only forecasts a plan that exists on the closing date', () => {
    const pkg = company([], '1000000')
    pkg.stockPlans[0]!.board_approval_date = '2026-01-01'
    refuses(
      () =>
        proForma(
          pkg,
          model({ pool: { planId: 'plan-2023', target: '10', promised: '' } }),
        ),
      /plan in effect on the closing date/,
    )
  })

  test('does not pick financing terms from two matching triggers by array order', () => {
    const issuance = safe('safe-1', 'sh-fern', '1000000', {})
    issuance.conversion_triggers.push({
      ...issuance.conversion_triggers[0],
      trigger_id: 'another-financing',
    })
    const pkg = company([issuance])
    refuses(() => proForma(pkg, model({})), /no unambiguous financing terms/)
    const explicit = proForma(
      pkg,
      model({
        convertibles: [
          { securityId: 'safe-1', include: true, terms: 'POST_MONEY_SAFE' },
        ],
      }),
    )
    assert.equal(explicit.conversions[0]!.basis, 'ROUND')
    assert.equal(explicit.conversions[0]!.triggerId, undefined)
  })

  test('a recorded full discount needs an override', () => {
    const pkg = company([
      safe('safe-1', 'sh-fern', '1000000', { conversion_discount: '1' }),
    ])
    refuses(
      () => proForma(pkg, model({})),
      /recorded discount must be under 100%/,
    )
    const corrected = proForma(
      pkg,
      model({
        convertibles: [{ securityId: 'safe-1', include: true, discount: '0' }],
      }),
    )
    assert.equal(corrected.conversions[0]!.basis, 'ROUND')
  })

  test('refuses what it cannot compute', () => {
    const pkg = company([safe('safe-1', 'sh-fern', '1000000', {})])
    refuses(
      () =>
        proForma(
          pkg,
          model({ convertibles: [{ securityId: 'cs-1', include: false }] }),
        ),
      /CS-1 is not an outstanding convertible/,
    )
    refuses(
      () => proForma(pkg, model({ currency: 'EUR' })),
      /SAFE-1 is in USD, not EUR/,
    )
    refuses(
      () =>
        proForma(
          company([], '1000000'),
          model({ pool: { planId: 'plan-2023', target: '95', promised: '' } }),
        ),
      /whole pre-money valuation/,
    )
    refuses(
      () =>
        proForma(
          pkg,
          model({ investors: [{ name: 'Big', amount: '3000000' }] }),
        ),
      /more than the new money/,
    )
  })
})

describe('a stored model', () => {
  test('has the shape the server keeps', () => {
    const model = emptyRoundModel('USD', '2025-01-01')
    assert.ok(isRoundModel(model))
    assert.ok(
      isRoundModel({
        ...model,
        pool: { planId: 'p', target: '10', promised: '' },
        investors: [{ name: 'Angel', amount: '1' }],
        convertibles: [{ securityId: 's', include: false }],
      }),
    )
    assert.ok(!isRoundModel({ ...model, convertiblesIn: 'LATER' }))
    assert.ok(!isRoundModel({ ...model, investors: [{ amount: 1 }] }))
    assert.ok(
      !isRoundModel({
        ...model,
        convertibles: [{ include: true, terms: 'WARRANT' }],
      }),
    )
  })
})

describe('note interest', () => {
  const note = (
    fields: Partial<NoteConversionMechanism> = {},
  ): NoteConversionMechanism => ({
    type: 'CONVERTIBLE_NOTE_CONVERSION',
    interest_rates: [{ rate: '0.05', accrual_start_date: '2024-01-01' }],
    day_count_convention: 'ACTUAL_365',
    interest_payout: 'DEFERRED',
    interest_accrual_period: 'DAILY',
    compounding_type: 'SIMPLE',
    ...fields,
  })

  test('accrues simple interest daily up to the closing date', () => {
    assert.equal(
      fixed(noteInterest(note(), dec(100000), '2024-12-31', 'N-1')),
      '5000',
    )
    assert.equal(
      fixed(
        noteInterest(
          note({ day_count_convention: '30_360' }),
          dec(100000),
          '2024-07-01',
          'N-1',
        ),
      ),
      '2500',
    )
  })

  test('Actual/360 counts calendar days, including leap day', () => {
    assert.equal(
      fixed(
        noteInterest(
          note({ day_count_convention: 'ACTUAL_360' }),
          dec(360000),
          '2024-07-01',
          'N-1',
        ),
      ),
      '9100',
    )
  })

  test('each rate runs to its end date or the next rate', () => {
    const rates = note({
      interest_rates: [
        {
          rate: '0.1',
          accrual_start_date: '2024-01-01',
          accrual_end_date: '2024-01-10',
        },
        { rate: '0.05', accrual_start_date: '2024-02-01' },
      ],
    })
    // 10 days at 10%, then 31 days at 5%.
    assert.equal(
      fixed(noteInterest(rates, dec(365000), '2024-03-03', 'N-1')),
      '2550',
    )
  })

  test('cash interest does not convert, and compounding needs a stated amount', () => {
    assert.equal(
      fixed(
        noteInterest(
          note({ interest_payout: 'CASH' }),
          dec(1),
          '2030-01-01',
          'N-1',
        ),
      ),
      '0',
    )
    refuses(
      () =>
        noteInterest(
          note({
            compounding_type: 'COMPOUNDING',
            interest_accrual_period: 'ANNUAL',
          }),
          dec(1),
          '2030-01-01',
          'N-1',
        ),
      /N-1's interest is not simple and daily/,
    )
  })
})
