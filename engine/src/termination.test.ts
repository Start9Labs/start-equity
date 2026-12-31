import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { exercisable, exercise } from './exercise.ts'
import { referenceCompany } from './fixture/reference-company.ts'
import { snapshot, validateLedger } from './ledger.ts'
import { readOcf, writeOcf } from './ocf/files.ts'
import {
  isAwardCancellation,
  isIssuance,
  isOption,
  type EquityCompensationIssuance,
  type Transaction,
} from './ocf/index.ts'
import { assertValidOcf } from './ocf/validate.testing.ts'
import {
  EngineError,
  issuanceOf,
  withTransactions,
  type Package,
} from './package.ts'
import { saveObject } from './objects.ts'
import { cancellation, reverseRemoval, transferStock } from './record.ts'
import {
  expiredOptions,
  expireOptions,
  formerRelationship,
  reverseTermination,
  terminate,
} from './termination.ts'
import { recordedTerminations } from './windows.ts'

const ids = () => {
  let n = 0
  return () => `new-${++n}`
}

const refuses = (run: () => unknown, message: RegExp) =>
  assert.throws(
    run,
    (e: unknown) => e instanceof EngineError && message.test(e.message),
  )

const voluntary = {
  date: '2025-07-01',
  type: 'VOLUNTARY_OTHER',
  relationship: 'EX_EMPLOYEE',
} as const
const today = '2026-01-01'

const withGrant = (changes: Partial<EquityCompensationIssuance>): Package => ({
  ...referenceCompany,
  transactions: referenceCompany.transactions.map((tx): Transaction =>
    isIssuance(tx) && isOption(tx) && tx.security_id === 'sec-opt-1'
      ? ({ ...tx, ...changes } as Transaction)
      : tx,
  ),
})

describe('terminating a stakeholder', () => {
  test('R-TERM-4: cancels unvested awards and starts the exercise window', () => {
    assert.equal(formerRelationship('EMPLOYEE'), 'EX_EMPLOYEE')
    assert.equal(formerRelationship('INVESTOR'), 'INVESTOR')
    const before = snapshot(referenceCompany, '2025-07-01')
    const done = terminate(referenceCompany, 'sh-dev', voluntary, today, ids())
    validateLedger(done.package, today)
    assertValidOcf(done.package)
    assert.deepEqual(done.effects, [
      {
        kind: 'cancel',
        securityId: 'sec-opt-1',
        customId: 'OPT-1',
        quantity: '60000',
      },
      {
        kind: 'window',
        securityId: 'sec-opt-1',
        customId: 'OPT-1',
        before: '2033-07-01',
        lastDay: '2025-09-29',
      },
    ])
    assert.deepEqual(
      issuanceOf(done.package, 'sec-opt-1'),
      issuanceOf(referenceCompany, 'sec-opt-1'),
      'R-TERM-4: the grant is unchanged',
    )
    assert.deepEqual(
      done.transactions.map(tx => tx.object_type),
      [
        'CE_STAKEHOLDER_STATUS',
        'TX_EQUITY_COMPENSATION_CANCELLATION',
        'TX_STOCK_PLAN_RETURN_TO_POOL',
      ],
    )
    assert.equal(done.relationship?.after, 'EX_EMPLOYEE')
    const after = snapshot(done.package, '2025-07-01')
    assert.equal(
      after.securities.get('sec-opt-1')!.outstanding.toFixed(),
      '60000',
    )
    assert.equal(
      after.stockPlans.get('plan-2023')!.available.toFixed(),
      before.stockPlans.get('plan-2023')!.available.plus(60000).toFixed(),
    )
    assert.ok(
      'quantity' in exercisable(done.package, 'sec-opt-1', '2025-09-29'),
    )
    assert.match(
      (
        exercisable(done.package, 'sec-opt-1', '2025-09-30') as {
          reason: string
        }
      ).reason,
      /expired on 2025-09-29/,
    )
  })

  test('a termination for cause ends the window on the termination date', () => {
    const done = terminate(
      referenceCompany,
      'sh-dev',
      { ...voluntary, type: 'INVOLUNTARY_WITH_CAUSE' },
      today,
      ids(),
    )
    const window = done.effects.find(effect => effect.kind === 'window')
    assert.equal(window?.kind === 'window' && window.lastDay, '2025-07-01')
  })

  test('a grant without a window for the type keeps its expiration', () => {
    const done = terminate(
      referenceCompany,
      'sh-dev',
      { ...voluntary, type: 'INVOLUNTARY_DEATH' },
      today,
      ids(),
    )
    assert.deepEqual(
      done.effects.map(e => e.kind),
      ['cancel', 'no-window'],
    )
  })

  test('unvested stock is left for a repurchase', () => {
    const done = terminate(
      referenceCompany,
      'sh-cleo',
      { date: '2024-06-01', type: 'VOLUNTARY_OTHER', relationship: 'OTHER' },
      today,
      ids(),
    )
    assert.deepEqual(done.effects, [
      {
        kind: 'repurchase',
        securityId: 'sec-cs-3',
        customId: 'CS-3',
        quantity: '50000',
      },
    ])
    const [status, ...removals] = done.transactions
    assert.deepEqual(removals, [])
    assert.partialDeepStrictEqual(status, {
      id: 'new-1',
      object_type: 'CE_STAKEHOLDER_STATUS',
      date: '2024-06-01',
      stakeholder_id: 'sh-cleo',
      new_status: 'TERMINATION_VOLUNTARY_OTHER',
    })
    assertValidOcf(done.package)
    assert.equal(
      snapshot(done.package, '2025-01-01')
        .securities.get('sec-cs-3')!
        .unvested.toFixed(),
      '50000',
    )
    refuses(
      () =>
        terminate(
          done.package,
          'sh-cleo',
          { date: '2024-06-01', type: 'VOLUNTARY_OTHER', relationship: '' },
          today,
          ids(),
        ),
      /was terminated on 2024-06-01/,
    )
  })

  test('a backdated termination cannot invalidate a transfer of restricted stock', () => {
    const base = {
      ...referenceCompany,
      transactions: referenceCompany.transactions.filter(
        tx => tx.date < '2024-12-01',
      ),
    }
    const newId = ids()
    const transfers = transferStock(
      base,
      'sec-cs-3',
      {
        date: '2024-11-01',
        quantity: '75000',
        stakeholderId: 'sh-ira',
        price: '0.10',
        consideration: '',
        customId: 'CS-transfer-after-vesting',
      },
      newId,
    )
    const pkg = withTransactions(base, transfers)
    refuses(
      () =>
        terminate(
          pkg,
          'sh-cleo',
          { ...voluntary, date: '2024-06-01' },
          today,
          newId,
        ),
      /Stock transactions exceed vested shares on 2024-11-01/,
    )
  })

  test('a balance certificate issued after a termination does not resume vesting', () => {
    const done = terminate(
      referenceCompany,
      'sh-ben',
      { date: '2025-08-01', type: 'VOLUNTARY_OTHER', relationship: '' },
      today,
      ids(),
    )
    const { stock_plan_id, ...template } = issuanceOf(
      referenceCompany,
      'sec-cs-6',
    ) as Extract<Transaction, { object_type: 'TX_STOCK_ISSUANCE' }>
    assert.equal(stock_plan_id, 'plan-2023')
    const pkg = withTransactions(done.package, [
      {
        ...template,
        id: 'tx-balance',
        security_id: 'sec-balance',
        custom_id: 'CS-9',
        stakeholder_id: 'sh-ben',
        date: '2025-09-01',
        quantity: '3900000',
        share_price: { amount: '0.0001', currency: 'USD' },
        vestings: [
          { date: '2025-09-01', amount: '2500000' },
          { date: '2026-01-15', amount: '1400000' },
        ],
      },
      {
        id: 'tx-partial',
        object_type: 'TX_STOCK_REPURCHASE',
        security_id: 'sec-cs-2',
        date: '2025-09-01',
        quantity: '100000',
        price: { amount: '0.0001', currency: 'USD' },
        balance_security_id: 'sec-balance',
      },
    ])
    assertValidOcf(pkg)
    assert.equal(
      snapshot(pkg, '2026-06-01')
        .securities.get('sec-balance')!
        .unvested.toFixed(),
      '1400000',
    )
  })

  test('does not change the current relationship ahead of a departure', () => {
    refuses(
      () =>
        terminate(referenceCompany, 'sh-dev', voluntary, '2025-06-30', ids()),
      /termination date cannot be in the future/,
    )
  })

  test('does not move the last day behind a recorded exercise', () => {
    const newId = ids()
    const { transactions } = exercise(
      referenceCompany,
      'sec-opt-1',
      {
        date: '2025-10-01',
        quantity: '1000',
        customId: 'CS-8',
        consideration: '',
      },
      newId,
    )
    const pkg = withTransactions(referenceCompany, transactions)
    refuses(
      () => terminate(pkg, 'sh-dev', voluntary, today, newId),
      /OPT-1 was exercised on 2025-10-01, after the proposed deadline 2025-09-29/,
    )
  })

  test('refuses conflicting imported windows for the same type', () => {
    const pkg = withGrant({
      termination_exercise_windows: [
        { reason: voluntary.type, period: 30, period_type: 'DAYS' },
        { reason: voluntary.type, period: 90, period_type: 'DAYS' },
      ],
    })
    assertValidOcf(pkg)
    refuses(
      () => terminate(pkg, 'sh-dev', voluntary, today, ids()),
      /OPT-1 has conflicting exercise windows/,
    )
  })
})

describe('expired options', () => {
  test('legacy plan options expire at the end of their window', () => {
    const pkg = withGrant({ object_type: 'TX_PLAN_SECURITY_ISSUANCE' })
    assertValidOcf(pkg)
    const done = terminate(pkg, 'sh-dev', voluntary, today, ids())
    assert.deepEqual(expiredOptions(done.package, '2025-09-29'), [])
    assert.deepEqual(
      expiredOptions(done.package, '2025-10-01').map(s => s.customId),
      ['OPT-1'],
    )
    assert.ok(
      'quantity' in exercisable(done.package, 'sec-opt-1', '2025-09-29'),
    )
    const [expiry] = expireOptions(done.package, '2025-10-01', () => 'expiry')
    assert.ok(expiry && 'transactions' in expiry)
    assert.deepEqual(
      expiry.transactions.map(tx => [tx.object_type, tx.date]),
      [
        ['TX_EQUITY_COMPENSATION_CANCELLATION', '2025-09-30'],
        ['TX_STOCK_PLAN_RETURN_TO_POOL', '2025-09-30'],
      ],
    )
    const expired = withTransactions(done.package, expiry.transactions)
    validateLedger(expired, today)
    const state = snapshot(expired, '2025-10-01')
    assert.equal(state.securities.get('sec-opt-1')!.status, 'cancelled')
    assert.deepEqual(expiredOptions(expired, '2025-10-01'), [])
  })

  test('a dated RSU or SAR is not an expired option', () => {
    for (const compensation_type of ['RSU', 'SSAR'] as const) {
      const pkg = withGrant({
        compensation_type,
        expiration_date: '2025-09-29',
        base_price: { amount: '0.10', currency: 'USD' },
      })
      assertValidOcf(pkg)
      assert.deepEqual(expiredOptions(pkg, today), [])
      assert.deepEqual(expireOptions(pkg, today, ids()), [])
    }
  })

  test('a later cancellation blocks only the conflicting expiry', () => {
    const newId = ids()
    const done = terminate(referenceCompany, 'sh-dev', voluntary, today, newId)
    const original = issuanceOf(done.package, 'sec-opt-1')
    assert.ok(isOption(original))
    const pkg = withTransactions(done.package, [
      ...cancellation(
        done.package,
        'sec-opt-1',
        {
          date: '2025-10-01',
          quantity: '1000',
          reason: 'Cancellation already recorded',
          returnToPool: true,
        },
        newId,
      ),
      {
        ...original,
        id: 'tx-sec-opt-4',
        security_id: 'sec-opt-4',
        custom_id: 'OPT-4',
        quantity: '1000',
        expiration_date: '2025-10-01',
      },
    ])
    assertValidOcf(pkg)
    validateLedger(pkg, today)
    const planned = expireOptions(pkg, today, newId)
    const blocked = planned.find(expiry => expiry.customId === 'OPT-1')
    assert.ok(blocked && 'problem' in blocked)
    assert.match(blocked.problem, /exceeds the 0 outstanding/)
    const ready = planned.find(expiry => expiry.customId === 'OPT-4')
    assert.ok(ready && 'transactions' in ready)
    const settled = snapshot(withTransactions(pkg, ready.transactions), today)
    assert.equal(
      settled.securities.get('sec-opt-1')!.outstanding.toFixed(),
      '59000',
    )
    assert.equal(settled.securities.get('sec-opt-4')!.status, 'cancelled')
  })
})

describe('R-TERM-8: reversing a termination', () => {
  const terminated = terminate(
    referenceCompany,
    'sh-dev',
    voluntary,
    today,
    ids(),
  )
  const [status] = terminated.transactions
  const cancelled = terminated.transactions.find(isAwardCancellation)!
  const sameDayCancellation = (pkg: Package, quantity: string) =>
    withTransactions(
      pkg,
      cancellation(
        pkg,
        cancelled.security_id,
        {
          date: status.date,
          quantity,
          reason: cancelled.reason_text!,
          returnToPool: true,
        },
        () => 'independent-cancellation',
      ),
    )
  const reverse = (pkg: Package, relationship = terminated.relationship) =>
    reverseTermination(pkg, 'sh-dev', status.id, relationship)

  test('leaves the ledger as it was before', () => {
    const { package: pkg, removed, relationship } = reverse(terminated.package)
    assert.deepEqual(pkg, referenceCompany)
    assert.deepEqual(
      new Set(removed.map(tx => tx.id)),
      new Set(terminated.transactions.map(tx => tx.id)),
    )
    assert.equal(relationship?.after, 'EMPLOYEE')
    assert.deepEqual(recordedTerminations(pkg.transactions, 'sh-dev'), [])
  })

  test('round-trips ownership through an OCF export', () => {
    const imported = readOcf(
      writeOcf(terminated.package, {
        asOf: today,
        generatedAt: `${today}T00:00:00Z`,
      }),
    ).package
    const { package: pkg } = reverseTermination(imported, 'sh-dev', status.id)
    assert.deepEqual(pkg.transactions, referenceCompany.transactions)
    assert.deepEqual(pkg.stakeholders, imported.stakeholders)
  })

  test('keeps an earlier same-day cancellation with the same reason', () => {
    const before = sameDayCancellation(referenceCompany, cancelled.quantity)
    const done = terminate(
      before,
      'sh-dev',
      { ...voluntary, relationship: '' },
      today,
      ids(),
    )
    assert.deepEqual(
      reverseTermination(done.package, 'sh-dev', done.transactions[0].id)
        .package,
      before,
    )
  })

  test('refuses a later same-day cancellation even with the same reason', () => {
    refuses(
      () => reverse(sameDayCancellation(terminated.package, '1')),
      /Reverse the cancellation of OPT-1 on 2025-07-01 first/,
    )
  })

  test('refuses to guess ownership for an unlinked imported status', () => {
    const unlinked = {
      ...terminated.package,
      transactions: terminated.package.transactions.map(tx => {
        if (tx.id !== status.id && tx.id !== cancelled.id) return tx
        const copy = { ...tx }
        delete copy.comments
        return copy
      }),
    }
    refuses(
      () => reverse(unlinked),
      /does not identify whether the cancellation/,
    )
  })

  test('keeps a relationship changed since', () => {
    const { package: moved } = saveObject(
      terminated.package,
      'stakeholder',
      'sh-dev',
      { current_relationship: 'ADVISOR' },
    )
    const { package: pkg, relationship } = reverse(moved)
    assert.equal(relationship, undefined)
    assert.equal(
      pkg.stakeholders.find(s => s.id === 'sh-dev')?.current_relationship,
      'ADVISOR',
    )
  })

  test('restores vesting when its cancellation was already reversed', () => {
    const { package: pkg } = reverse(
      reverseRemoval(terminated.package, cancelled.id).package,
    )
    assert.deepEqual(pkg, referenceCompany)
  })

  test('refuses until what was recorded after it is reversed', () => {
    let n = 0
    const [expiry] = expireOptions(
      terminated.package,
      today,
      () => `expiry-${++n}`,
    )
    assert.ok(expiry && 'transactions' in expiry)
    refuses(
      () => reverse(withTransactions(terminated.package, expiry.transactions)),
      /Reverse the cancellation of OPT-1 on 2025-09-30 first/,
    )
    const again = terminate(
      terminated.package,
      'sh-dev',
      { ...voluntary, date: '2025-08-01', relationship: '' },
      today,
      () => 'later',
    )
    refuses(
      () => reverse(again.package),
      /Reverse the termination of 2025-08-01 first/,
    )
    refuses(
      () => reverseTermination(terminated.package, 'sh-founder', status.id),
      /No such termination/,
    )
  })
})
