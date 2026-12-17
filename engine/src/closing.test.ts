import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  addClosing,
  closeRound,
  closingDraft,
  convertsToAuthorization,
  financingClasses,
  type LaterClosingInput,
} from './closing.ts'
import { dec } from './decimal.ts'
import { classAuthorization } from './events.ts'
import { referenceCompany } from './fixture/reference-company.ts'
import { nextCustomId } from './issue.ts'
import { snapshot, validateLedger } from './ledger.ts'
import { isIssuance, type Financing } from './ocf/index.ts'
import { assertValidOcf } from './ocf/validate.testing.ts'
import { EngineError, type Package, withTransactions } from './package.ts'
import { proForma, type RoundModel } from './round.ts'

const ids = () => {
  let n = 0
  return () => `new-${++n}`
}

const refuses = (run: () => unknown, message: RegExp) =>
  assert.throws(
    run,
    (e: unknown) => e instanceof EngineError && message.test(e.message),
  )

/** The reference company before its Series Seed, with both SAFEs outstanding. */
const beforeSeed: Package = (() => {
  const issued = new Set(
    referenceCompany.transactions
      .filter(tx => isIssuance(tx) && tx.date < '2024-06-01')
      .map(tx => (tx as { security_id: string }).security_id),
  )
  return {
    ...referenceCompany,
    financings: [],
    stockClasses: referenceCompany.stockClasses.filter(
      c => c.class_type === 'COMMON',
    ),
    transactions: referenceCompany.transactions.filter(
      tx =>
        tx.date < '2024-06-01' &&
        (!('security_id' in tx) || issued.has(tx.security_id)),
    ),
  }
})()

const model: RoundModel = {
  date: '2024-06-01',
  currency: 'USD',
  preMoneyValuation: '10000000',
  newMoney: '1500000',
  investors: [
    { stakeholderId: 'sh-halo', amount: '1000000' },
    { name: 'New Angel LLC', amount: '500000' },
  ],
  pool: { planId: 'plan-2023', target: '15', promised: '' },
  convertiblesIn: 'PRE_MONEY',
  convertibles: [],
}

describe('closing a priced round', () => {
  test('the draft follows the pro forma, with a shadow series per conversion price', () => {
    const result = proForma(beforeSeed, model)
    const draft = closingDraft(beforeSeed, model, 'Series Seed')
    assert.deepEqual(
      draft.classes.map(c => [c.name, c.prefix, c.price]),
      [
        ['Series Seed Preferred Stock', 'PS-', result.price.toFixed()],
        [
          'Series Seed-1 Preferred Stock',
          'PS1-',
          result.conversions[0]!.price.toFixed(),
        ],
        [
          'Series Seed-2 Preferred Stock',
          'PS2-',
          result.conversions[1]!.price.toFixed(),
        ],
      ],
    )
    assert.deepEqual(
      draft.issues.map(i => [i.customId, i.shares]),
      [
        ['PS-1', result.purchases[0]!.shares.toFixed()],
        ['PS-2', result.purchases[1]!.shares.toFixed()],
        ['PS1-1', result.conversions[0]!.shares.toFixed()],
        ['PS2-1', result.conversions[1]!.shares.toFixed()],
      ],
    )
    assert.equal(draft.pool?.increase, result.poolIncrease.toFixed())
    assert.equal(draft.convertsTo, 'cls-common')
  })

  test('records the classes, issuances, conversions, pool and financing as one valid ledger', () => {
    const draft = closingDraft(beforeSeed, model, 'Series Seed')
    const closing = closeRound(beforeSeed, draft, draft, ids())
    validateLedger(closing.package, '2026-01-01')
    assertValidOcf(closing.package)
    const after = snapshot(closing.package, '2024-06-01')
    for (const securityId of ['sec-safe-1', 'sec-safe-2']) {
      assert.equal(after.securities.get(securityId)!.status, 'converted')
    }
    const result = proForma(beforeSeed, model)
    assert.ok(
      after.totals.fullyDiluted.eq(result.postMoneyShares),
      `${after.totals.fullyDiluted} ≠ ${result.postMoneyShares}`,
    )
    assert.equal(closing.financing.issuance_ids.length, 4)
    assert.equal(closing.stakeholders[0]!.name.legal_name, 'New Angel LLC')
    for (const cls of closing.stockClasses) {
      assert.ok(
        after.stockClasses
          .get(cls.id)!
          .outstanding.eq(cls.initial_shares_authorized),
      )
      assert.ok(!('participation_cap_multiple' in cls))
    }
  })

  test('shows the dated authorization and counts only stock and reserves that use it', () => {
    const draft = closingDraft(beforeSeed, model, 'Series Seed')
    const needed = proForma(beforeSeed, model).postMoneyShares.toFixed()
    const pkg = withTransactions(
      {
        ...beforeSeed,
        stockClasses: [
          ...beforeSeed.stockClasses,
          { ...beforeSeed.stockClasses[0]!, id: 'cls-other' },
        ],
        stockPlans: [
          ...beforeSeed.stockPlans,
          {
            ...beforeSeed.stockPlans[0]!,
            id: 'plan-other',
            stock_class_ids: ['cls-other'],
          },
        ],
      },
      [
        {
          id: 'tx-other',
          object_type: 'TX_STOCK_ISSUANCE',
          security_id: 'sec-other',
          custom_id: 'OT-1',
          date: '2024-01-01',
          stakeholder_id: 'sh-halo',
          stock_class_id: 'cls-other',
          quantity: '100',
          share_price: { amount: '1', currency: 'USD' },
          security_law_exemptions: [],
          stock_legend_ids: [],
        },
        classAuthorization(
          beforeSeed,
          'cls-common',
          {
            date: draft.date,
            shares: '12000000',
            boardApproval: '',
            stockholderApproval: '',
          },
          ids(),
        ),
      ],
    )
    const capacity = convertsToAuthorization(pkg, draft)!
    assert.equal(String(capacity.authorized), '12000000')
    assert.equal(capacity.needed?.toFixed(), needed)
    const closing = closeRound(
      beforeSeed,
      draft,
      { ...draft, convertsToAuthorized: needed },
      ids(),
    )
    const after = snapshot(closing.package, draft.date)
    assert.equal(
      String(after.stockClasses.get('cls-common')!.authorized),
      needed,
    )
  })

  test('a later closing uses the same financing and needs authorization on its date', () => {
    const draft = closingDraft(beforeSeed, model, 'Series Seed')
    const first = closeRound(beforeSeed, draft, draft, ids())
    const { classes } = financingClasses(first.package, first.financing.id)
    const round = classes.find(c => c.default_id_prefix === 'PS-')!
    const customId = nextCustomId(first.package, 'PS-')
    assert.equal(customId, 'PS-3')
    assert.equal(nextCustomId(first.package, 'PS-', [' PS-3 ', 'PS-5']), 'PS-4')
    const input: LaterClosingInput = {
      date: '2024-07-01',
      issues: [
        {
          name: 'Late Fund LP',
          stakeholderType: 'INSTITUTION',
          classKey: round.id,
          shares: '100000',
          price: round.price_per_share!.amount,
          customId,
        },
      ],
    }
    const shares = dec(round.initial_shares_authorized).plus(100000).toFixed()
    const date = '2024-07-02'
    const authorization = classAuthorization(
      first.package,
      round.id,
      { date, shares, boardApproval: '', stockholderApproval: '' },
      () => 'tx-authorize-seed',
    )
    const changed = withTransactions(first.package, [authorization])
    let id = 0
    const laterId = () => `later-${++id}`
    refuses(
      () => addClosing(changed, first.financing.id, input, laterId),
      /above its .* authorized shares/,
    )
    const decreases = classAuthorization(
      changed,
      round.id,
      {
        date: '2024-08-01',
        shares: round.initial_shares_authorized,
        boardApproval: '',
        stockholderApproval: '',
      },
      () => 'tx-lower-seed-authorization',
    )
    const onAuthorization = { ...input, date }
    refuses(
      () =>
        addClosing(
          withTransactions(changed, [decreases]),
          first.financing.id,
          onAuthorization,
          laterId,
        ),
      /outstanding on 2024-08-01/,
    )
    const later = addClosing(
      changed,
      first.financing.id,
      onAuthorization,
      laterId,
    )
    assertValidOcf(later.package)
    validateLedger(later.package, '2026-01-01')
    assert.equal(later.financing.issuance_ids.length, 5)
    assert.equal(
      snapshot(later.package, date)
        .stockClasses.get(round.id)!
        .outstanding.toFixed(),
      shares,
    )
    refuses(
      () =>
        addClosing(
          first.package,
          first.financing.id,
          { date: '2024-05-01', issues: [] },
          ids(),
        ),
      /first closed on 2024-06-01/,
    )
  })

  test('a later closing cannot predate the approval of a class added to a financing', () => {
    const seed = referenceCompany.financings[0]!
    const financing: Financing = {
      ...seed,
      date: '2024-01-15',
      issuance_ids: ['tx-sec-cs-1', ...seed.issuance_ids],
    }
    const pkg: Package = {
      ...referenceCompany,
      financings: [financing],
      stockClasses: referenceCompany.stockClasses.map(cls =>
        cls.id === 'cls-seed'
          ? { ...cls, initial_shares_authorized: '1600000' }
          : cls,
      ),
    }
    const input: LaterClosingInput = {
      date: '2024-05-01',
      issues: [
        {
          stakeholderId: 'sh-halo',
          classKey: 'cls-seed',
          shares: '100',
          price: '1.00',
          customId: 'PS-2',
        },
      ],
    }
    refuses(
      () => addClosing(pkg, financing.id, input, ids()),
      /Series Seed Preferred Stock is not approved on 2024-05-01/,
    )
    const onApproval = { ...input, date: '2024-06-01' }
    const closed = addClosing(pkg, financing.id, onApproval, ids())
    assert.equal(
      snapshot(closed.package, onApproval.date)
        .stockClasses.get('cls-seed')!
        .outstanding.toFixed(),
      '1500100',
    )
  })

  test('refuses what the documents could not say', () => {
    const draft = closingDraft(beforeSeed, model, 'Series Seed')
    refuses(
      () =>
        closeRound(
          beforeSeed,
          draft,
          {
            ...draft,
            issues: draft.issues.map((i, n) =>
              n === 1 ? { ...i, customId: 'PS-1' } : i,
            ),
          },
          ids(),
        ),
      /PS-1 is already in use/,
    )
    refuses(
      () =>
        closeRound(
          beforeSeed,
          draft,
          {
            ...draft,
            issues: draft.issues.map((i, n) =>
              n === 1 ? { ...i, stakeholderType: undefined } : i,
            ),
          },
          ids(),
        ),
      /person or an institution/,
    )
    refuses(
      () =>
        closeRound(
          beforeSeed,
          draft,
          {
            ...draft,
            classes: [
              { ...draft.classes[0]!, name: 'Common Stock' },
              ...draft.classes.slice(1),
            ],
          },
          ids(),
        ),
      /already named Common Stock/,
    )
    refuses(
      () =>
        closeRound(
          beforeSeed,
          draft,
          {
            ...draft,
            classes: [
              { ...draft.classes[0]!, authorized: '1' },
              ...draft.classes.slice(1),
            ],
          },
          ids(),
        ),
      /above its 1 authorized shares/,
    )
    refuses(
      () => closeRound(beforeSeed, draft, { ...draft, currency: 'EUR' }, ids()),
      /convertible is not in EUR/,
    )
    refuses(
      () =>
        closingDraft(beforeSeed, { ...model, investors: [] }, 'Series Seed'),
      /Assign all new money to named investors/,
    )
    refuses(
      () =>
        closingDraft(
          beforeSeed,
          {
            ...model,
            convertibles: [
              {
                name: 'Bridge',
                include: true,
                terms: 'POST_MONEY_SAFE',
                amount: '1',
              },
            ],
          },
          'Series Seed',
        ),
      /Remove the convertibles the pro forma adds/,
    )
  })
})
