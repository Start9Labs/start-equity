import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { referenceOf } from './documents.ts'
import { referenceCompany } from './fixture/reference-company.ts'
import { acceptance } from './issue.ts'
import {
  returnsToPoolByDefault,
  snapshot,
  validateAppendedVesting,
  validateLedger,
} from './ledger.ts'
import type { Transaction } from './ocf/index.ts'
import { assertValidOcf } from './ocf/validate.testing.ts'
import { EngineError, type Package } from './package.ts'
import {
  cancellation,
  recordedConditions,
  recordFieldProblem,
  recordQuantity,
  repurchase,
  reverseRemoval,
  transferStock,
  vestingAcceleration,
  vestingTrigger,
} from './record.ts'

const ids = () => {
  let n = 0
  return () => `new-${++n}`
}

const withTransactions = (...transactions: Transaction[]): Package => ({
  ...referenceCompany,
  transactions: [...referenceCompany.transactions, ...transactions],
})

const security = (pkg: Package, id: string, asOf: string) =>
  snapshot(pkg, asOf).securities.get(id)!

const refuses = (run: () => unknown, message: RegExp) =>
  assert.throws(
    run,
    (e: unknown) => e instanceof EngineError && message.test(e.message),
  )

describe('transfers', () => {
  const input = {
    date: '2025-01-15',
    stakeholderId: 'sh-ira',
    quantity: '100000',
    price: '1.00',
    customId: 'CS-8',
    consideration: '$100,000.00 in cash',
  }

  test('the buyer holds the shares in a new certificate', () => {
    const pkg = withTransactions(
      ...transferStock(referenceCompany, 'sec-cs-2', input, ids()),
    )
    validateLedger(pkg, '2026-01-01')
    assertValidOcf(pkg)
    const after = snapshot(pkg, '2025-01-15')
    assert.equal(
      after.securities.get('sec-cs-2')!.outstanding.toFixed(),
      '3900000',
    )
    assert.equal(after.securities.get('new-1')!.stakeholderId, 'sh-ira')
    assert.equal(after.securities.get('new-1')!.vested.toFixed(), '100000')
    assert.equal(
      after.securities.get('sec-cs-2')!.vested.toFixed(),
      security(referenceCompany, 'sec-cs-2', '2025-01-15')
        .vested.minus(100000)
        .toFixed(),
    )
  })

  const balancedTransfer = (
    quantity: string,
    remainder: string,
    date = input.date,
  ): Transaction[] => {
    const [issued, transfer] = transferStock(
      referenceCompany,
      'sec-cs-2',
      { ...input, date, quantity: '1' },
      ids(),
    )
    assert(issued?.object_type === 'TX_STOCK_ISSUANCE')
    assert(transfer?.object_type === 'TX_STOCK_TRANSFER')
    return [
      { ...issued, quantity },
      {
        ...issued,
        id: 'tx-balance',
        security_id: 'sec-balance',
        custom_id: 'CS-9',
        stakeholder_id: 'sh-ben',
        quantity: remainder,
      },
      { ...transfer, quantity, balance_security_id: 'sec-balance' },
    ]
  }

  test('R-APPEND-2, R-APPEND-3: a transfer with a balance moves vested shares only', () => {
    const appended =
      (...args: Parameters<typeof balancedTransfer>) =>
      () => {
        const added = balancedTransfer(...args)
        validateAppendedVesting(
          referenceCompany,
          withTransactions(...added),
          added,
        )
      }
    appended('1000000', '3000000', '2027-01-16')()
    refuses(
      appended('2500000', '1500000'),
      /Stock transactions exceed vested shares/,
    )
    refuses(
      appended('1000000', '3000000'),
      /still has unvested shares.*transfer without a balance certificate/,
    )
  })

  test('R-APPEND-3: balance validation preserves pre-issuance vesting starts', () => {
    const transfer = balancedTransfer('1000000', '3000000', '2027-01-16')
    const previous = withTransactions(...transfer)
    const stock = referenceCompany.transactions.find(
      tx => tx.id === 'tx-sec-cs-2',
    )
    assert(stock?.object_type === 'TX_STOCK_ISSUANCE')
    const added: Transaction[] = [
      {
        id: 'tx-future-vesting-start',
        object_type: 'TX_VESTING_START',
        security_id: 'sec-future',
        date: '2027-01-15',
        vesting_condition_id: 'start',
      },
      {
        ...stock,
        id: 'tx-future-issuance',
        security_id: 'sec-future',
        custom_id: 'CS-10',
        date: '2027-02-01',
        quantity: '1',
      },
    ]
    const candidate = withTransactions(...transfer, ...added)
    validateLedger(candidate, '2027-02-01')
    validateAppendedVesting(previous, candidate, added)
  })

  test('a backdated transfer cannot spend vesting needed by a later transfer', () => {
    const newId = ids()
    const later = transferStock(
      referenceCompany,
      'sec-cs-2',
      { ...input, date: '2024-01-31', quantity: '1000000' },
      newId,
    )
    const pkg = withTransactions(...later)
    refuses(
      () =>
        transferStock(
          pkg,
          'sec-cs-2',
          { ...input, date: '2024-01-16', customId: 'CS-9' },
          newId,
        ),
      /Stock transactions exceed vested shares on 2024-01-31/,
    )
  })

  test('recording a start cannot take vesting away from a recorded transfer', () => {
    const newId = ids()
    const unstarted: Package = {
      ...referenceCompany,
      transactions: referenceCompany.transactions.filter(
        tx => tx.id !== 'tx-sec-cs-2-vesting-start',
      ),
    }
    const transfer = transferStock(
      unstarted,
      'sec-cs-2',
      { ...input, date: '2024-01-31', quantity: '1000000' },
      newId,
    )
    const pkg = {
      ...unstarted,
      transactions: [...unstarted.transactions, ...transfer],
    }
    for (const date of ['2023-07-15', '2024-02-01']) {
      refuses(
        () =>
          vestingTrigger(
            pkg,
            'sec-cs-2',
            { conditionId: 'start', date },
            newId,
          ),
        /Stock transactions exceed vested shares/,
      )
    }
  })

  test('a backdated transfer must respect an already-recorded later start', () => {
    const pkg: Package = {
      ...referenceCompany,
      transactions: referenceCompany.transactions.map(tx =>
        tx.id === 'tx-sec-cs-2-vesting-start'
          ? { ...tx, date: '2024-02-01' }
          : tx,
      ),
    }
    refuses(
      () =>
        transferStock(pkg, 'sec-cs-2', { ...input, date: '2024-01-31' }, ids()),
      /Stock transactions exceed vested shares on 2024-02-01/,
    )
  })

  test('only vested shares move, to someone else, under an unused ID', () => {
    refuses(
      () =>
        transferStock(
          referenceCompany,
          'sec-cs-2',
          { ...input, date: '2023-06-01' },
          ids(),
        ),
      /^Only 0 vested shares/,
    )
    refuses(
      () =>
        transferStock(
          referenceCompany,
          'sec-cs-2',
          { ...input, stakeholderId: 'sh-ben' },
          ids(),
        ),
      /already belong/,
    )
    refuses(
      () =>
        transferStock(
          referenceCompany,
          'sec-cs-2',
          { ...input, customId: 'CS-1' },
          ids(),
        ),
      /CS-1 is already in use/,
    )
    refuses(
      () => transferStock(referenceCompany, 'sec-opt-1', input, ids()),
      /Only stock/,
    )
    refuses(
      () =>
        transferStock(
          referenceCompany,
          'sec-cs-2',
          { ...input, date: '2022-01-01' },
          ids(),
        ),
      /issued on 2023-01-15/,
    )
  })
})

describe('cancellations and repurchases', () => {
  const unvested = {
    date: '2025-07-01',
    quantity: '60000',
    reason: 'Unvested at termination',
    returnToPool: true,
  }

  test('a cancellation of the unvested part returns it to the pool and stops vesting', () => {
    const before = snapshot(referenceCompany, '2025-07-01')
    assert.equal(
      before.securities.get('sec-opt-1')!.unvested.toFixed(),
      '60000',
    )
    const added = cancellation(referenceCompany, 'sec-opt-1', unvested, ids())
    assert.deepEqual(
      added.map(tx => tx.object_type),
      ['TX_EQUITY_COMPENSATION_CANCELLATION', 'TX_STOCK_PLAN_RETURN_TO_POOL'],
    )
    const pkg = withTransactions(...added)
    validateLedger(pkg, '2026-01-01')
    assertValidOcf(pkg)
    const later = snapshot(pkg, '2027-07-01')
    assert.equal(later.securities.get('sec-opt-1')!.vested.toFixed(), '60000')
    assert.equal(later.securities.get('sec-opt-1')!.unvested.toFixed(), '0')
    assert.equal(
      snapshot(pkg, '2025-07-01')
        .stockPlans.get('plan-2023')!
        .available.toFixed(),
      before.stockPlans.get('plan-2023')!.available.plus(60000).toFixed(),
    )
  })

  test('stock that inherited a plan can be returned under that plan’s default', () => {
    const date = '2026-01-01'
    const pkg = {
      ...referenceCompany,
      transactions: referenceCompany.transactions.map(tx => {
        if (
          tx.object_type !== 'TX_STOCK_ISSUANCE' ||
          tx.security_id !== 'sec-cs-7'
        ) {
          return tx
        }
        const { stock_plan_id, ...issuance } = tx
        return issuance
      }),
    }
    const { stockPlanId } = security(pkg, 'sec-cs-7', date)
    const plan = pkg.stockPlans.find(p => p.id === stockPlanId)!
    const [, returned] = cancellation(
      pkg,
      'sec-cs-7',
      {
        date,
        quantity: '34000',
        reason: 'Cancelled',
        returnToPool: returnsToPoolByDefault(plan),
      },
      ids(),
    )
    assert.equal(returned?.object_type, 'TX_STOCK_PLAN_RETURN_TO_POOL')
    assert.ok(returned && 'stock_plan_id' in returned)
    assert.equal(returned.stock_plan_id, 'plan-2023')
  })

  test('a cancellation must take every unvested share', () => {
    refuses(
      () =>
        cancellation(
          referenceCompany,
          'sec-opt-1',
          { ...unvested, quantity: '10000' },
          ids(),
        ),
      /leaves 50000 unvested/,
    )
    refuses(
      () =>
        cancellation(
          referenceCompany,
          'sec-opt-1',
          { ...unvested, quantity: '120001' },
          ids(),
        ),
      /Only 120000 is outstanding/,
    )
    refuses(
      () =>
        cancellation(
          referenceCompany,
          'sec-opt-1',
          { ...unvested, reason: ' ' },
          ids(),
        ),
      /Reason is required/,
    )
  })

  test('a convertible is cancelled by amount', () => {
    const [tx] = cancellation(
      referenceCompany,
      'sec-safe-1',
      {
        date: '2023-12-01',
        quantity: '500000',
        reason: 'Refunded',
        returnToPool: false,
      },
      ids(),
    )
    assert.deepEqual(tx, {
      id: 'new-1',
      object_type: 'TX_CONVERTIBLE_CANCELLATION',
      security_id: 'sec-safe-1',
      date: '2023-12-01',
      reason_text: 'Refunded',
      amount: { amount: '500000', currency: 'USD' },
    })
    const sec = security(withTransactions(tx!), 'sec-safe-1', '2023-12-01')
    assert.equal(sec.status, 'cancelled')
  })

  test('a repurchase buys back stock at a price', () => {
    const added = repurchase(
      referenceCompany,
      'sec-cs-2',
      {
        date: '2023-06-01',
        quantity: '4000000',
        price: { amount: '0.0001', currency: 'USD' },
        consideration: '',
        returnToPool: false,
      },
      ids(),
    )
    assert.deepEqual(added, [
      {
        id: 'new-1',
        object_type: 'TX_STOCK_REPURCHASE',
        security_id: 'sec-cs-2',
        date: '2023-06-01',
        quantity: '4000000',
        price: { amount: '0.0001', currency: 'USD' },
      },
    ])
    const pkg = withTransactions(...added)
    validateLedger(pkg, '2026-01-01')
    assert.equal(security(pkg, 'sec-cs-2', '2026-01-01').status, 'repurchased')
    refuses(
      () =>
        repurchase(
          referenceCompany,
          'sec-opt-1',
          {
            date: '2025-07-01',
            quantity: '1',
            price: { amount: '0', currency: 'USD' },
            consideration: '',
            returnToPool: false,
          },
          ids(),
        ),
      /Only stock/,
    )
  })
})

describe('vesting', () => {
  test('an acceleration vests unvested shares on its date', () => {
    const before = security(referenceCompany, 'sec-opt-1', '2024-01-01')
    const tx = vestingAcceleration(
      referenceCompany,
      'sec-opt-1',
      { date: '2024-01-01', quantity: '10000', reason: 'Board approval' },
      ids(),
    )
    const after = security(withTransactions(tx), 'sec-opt-1', '2024-01-01')
    assert.equal(after.vested.toFixed(), before.vested.plus(10000).toFixed())
    refuses(
      () =>
        vestingAcceleration(
          referenceCompany,
          'sec-opt-1',
          { date: '2024-01-01', quantity: '120001', reason: 'All' },
          ids(),
        ),
      /Only 120000 is unvested/,
    )
  })

  test('an acceleration after the vesting stop does not record', () => {
    const pkg = withTransactions({
      id: 'partial-cancellation',
      object_type: 'TX_EQUITY_COMPENSATION_CANCELLATION',
      security_id: 'sec-opt-1',
      date: '2024-01-01',
      quantity: '10000',
      reason_text: 'Imported cancellation',
    })
    assert.equal(
      security(pkg, 'sec-opt-1', '2024-02-01').unvested.toFixed(),
      '110000',
    )
    refuses(
      () =>
        vestingAcceleration(
          pkg,
          'sec-opt-1',
          { date: '2024-02-01', quantity: '1000', reason: 'Board approval' },
          ids(),
        ),
      /Vesting stopped on 2024-01-01/,
    )
  })

  test('an explicit schedule has no recordable terms-derived conditions', () => {
    const pkg: Package = {
      ...referenceCompany,
      transactions: referenceCompany.transactions.map(tx =>
        tx.object_type === 'TX_STOCK_ISSUANCE' && tx.security_id === 'sec-cs-2'
          ? { ...tx, vestings: [{ date: tx.date, amount: tx.quantity }] }
          : tx,
      ),
    }
    assert.deepEqual(recordedConditions(pkg, 'sec-cs-2'), [])
    refuses(
      () =>
        vestingTrigger(
          pkg,
          'sec-cs-2',
          { conditionId: 'start', date: '2023-01-15' },
          ids(),
        ),
      /Choose a vesting condition/,
    )
  })

  test('a vesting start is recorded once, even before the issue date', () => {
    assert.deepEqual(recordedConditions(referenceCompany, 'sec-opt-1'), [
      { id: 'start', type: 'VESTING_START_DATE', recorded: '2023-07-01' },
    ])
    refuses(
      () =>
        vestingTrigger(
          referenceCompany,
          'sec-opt-1',
          { conditionId: 'start', date: '2023-07-01' },
          ids(),
        ),
      /recorded on 2023-07-01/,
    )
    const unstarted: Package = {
      ...referenceCompany,
      transactions: referenceCompany.transactions.filter(
        tx => tx.id !== 'tx-sec-opt-1-vesting-start',
      ),
    }
    assert.deepEqual(recordedConditions(unstarted, 'sec-opt-1'), [
      { id: 'start', type: 'VESTING_START_DATE' },
    ])
    assert.equal(
      security(unstarted, 'sec-opt-1', '2025-07-01').vested.toFixed(),
      '60000',
    )
    const tx = vestingTrigger(
      unstarted,
      'sec-opt-1',
      { conditionId: 'start', date: '2022-07-01' },
      ids(),
    )
    assert.equal(tx.object_type, 'TX_VESTING_START')
    assert.equal(
      security(
        { ...unstarted, transactions: [...unstarted.transactions, tx] },
        'sec-opt-1',
        '2025-07-01',
      ).vested.toFixed(),
      '90000',
    )
  })
})

describe('reversing a cancellation or repurchase', () => {
  test('restores the security and takes back its pool return and balance certificate', () => {
    const { package: pkg, removed } = reverseRemoval(
      referenceCompany,
      'tx-sec-cs-3-repurchase',
    )
    assert.deepEqual(
      removed.map(tx => tx.id),
      ['tx-sec-cs-3-repurchase', 'tx-sec-cs-3-return', 'tx-sec-cs-6'],
    )
    validateLedger(pkg, '2026-01-01')
    const after = snapshot(pkg, '2026-01-01')
    assert.equal(
      after.securities.get('sec-cs-3')!.outstanding.toFixed(),
      '100000',
    )
    assert.equal(after.securities.get('sec-cs-3')!.status, 'outstanding')
    assert.equal(after.securities.has('sec-cs-6'), false)
  })

  test('takes back a cancellation recorded here with its return', () => {
    const added = cancellation(
      referenceCompany,
      'sec-opt-1',
      {
        date: '2025-07-01',
        quantity: '60000',
        reason: 'Left',
        returnToPool: true,
      },
      ids(),
    )
    const { package: pkg } = reverseRemoval(withTransactions(...added), 'new-1')
    assert.deepEqual(pkg.transactions, referenceCompany.transactions)
  })

  test('same-day removals undo only the pool return that was recorded with them', () => {
    const newId = ids()
    const date = '2028-01-01'
    const input = { date, quantity: '10000', reason: 'Cancelled' }
    const first = cancellation(
      referenceCompany,
      'sec-opt-1',
      { ...input, returnToPool: false },
      newId,
    )
    const second = cancellation(
      withTransactions(...first),
      'sec-opt-1',
      { ...input, returnToPool: true },
      newId,
    )
    const both = withTransactions(...first, ...second)

    const reversed = reverseRemoval(both, first[0]!.id)
    assert.deepEqual(reversed.removed, first)
    assert.equal(
      snapshot(reversed.package, date)
        .stockPlans.get('plan-2023')!
        .available.toFixed(),
      snapshot(both, date).stockPlans.get('plan-2023')!.available.toFixed(),
    )
    assert.deepEqual(reverseRemoval(both, second[0]!.id).removed, second)
  })

  test('an import with multiple possible sources for a pool return cannot be reversed', () => {
    const newId = ids()
    const date = '2028-01-01'
    const input = {
      date,
      quantity: '10000',
      reason: 'Cancelled',
      returnToPool: false,
    }
    const first = cancellation(referenceCompany, 'sec-opt-1', input, newId)[0]!
    const second = cancellation(
      withTransactions(first),
      'sec-opt-1',
      input,
      newId,
    )[0]!
    const pkg = withTransactions(first, second, {
      id: 'unlinked-return',
      object_type: 'TX_STOCK_PLAN_RETURN_TO_POOL',
      security_id: 'sec-opt-1',
      stock_plan_id: 'plan-2023',
      quantity: '10000',
      date,
      reason_text: 'Returned',
    })
    validateLedger(pkg, date)
    refuses(
      () => reverseRemoval(pkg, first.id),
      /does not identify which removal/,
    )
    refuses(
      () => reverseRemoval(pkg, second.id),
      /does not identify which removal/,
    )
  })

  test('a cleared retirement balance separates unlinked returns on the same date', () => {
    const date = '2028-01-01'
    const removed = {
      object_type: 'TX_EQUITY_COMPENSATION_CANCELLATION',
      security_id: 'sec-opt-1',
      quantity: '10000',
      date,
      reason_text: 'Cancelled',
    } as const
    const returned = {
      object_type: 'TX_STOCK_PLAN_RETURN_TO_POOL',
      security_id: 'sec-opt-1',
      stock_plan_id: 'plan-2023',
      quantity: '10000',
      date,
      reason_text: 'Returned',
    } as const
    const first = [
      { ...removed, id: 'first' },
      { ...returned, id: 'return-1' },
    ]
    const second = [
      { ...removed, id: 'second' },
      { ...returned, id: 'return-2' },
    ]
    const pkg = withTransactions(...first, ...second)
    validateLedger(pkg, date)
    const reversed = reverseRemoval(pkg, 'first')
    assert.deepEqual(reversed.removed, first)
    assert.deepEqual(reversed.package.transactions.slice(-2), second)
    validateLedger(reversed.package, date)
    assert.deepEqual(reverseRemoval(pkg, 'second').removed, second)
  })

  test('refuses to remove a balance certificate with its own vesting', () => {
    const date = '2025-03-01'
    const pkg: Package = {
      ...referenceCompany,
      transactions: referenceCompany.transactions.map((tx): Transaction =>
        tx.object_type === 'TX_STOCK_ISSUANCE' && tx.security_id === 'sec-cs-6'
          ? { ...tx, vestings: [{ date: '2026-03-01', amount: tx.quantity }] }
          : tx,
      ),
    }
    const acceleration = vestingAcceleration(
      pkg,
      'sec-cs-6',
      { date, quantity: '10000', reason: 'Board approval' },
      ids(),
    )
    refuses(
      () =>
        reverseRemoval(
          { ...pkg, transactions: [...pkg.transactions, acceleration] },
          'tx-sec-cs-3-repurchase',
        ),
      /CS-6, the certificate for the rest, has transactions of its own/,
    )
  })

  test('refuses to leave a document reference to an undone transaction', () => {
    const removal = referenceCompany.transactions.find(
      tx => tx.id === 'tx-sec-cs-3-repurchase',
    )!
    const pkg: Package = {
      ...referenceCompany,
      documents: [
        {
          id: 'board-approval',
          object_type: 'DOCUMENT',
          uri: 'https://example.com/board-approval',
          md5: 'd41d8cd98f00b204e9800998ecf8427e',
          related_objects: [referenceOf(removal)],
        },
      ],
    }
    refuses(
      () => reverseRemoval(pkg, removal.id),
      /The stock repurchase has documents attached/,
    )
  })

  test('refuses what it cannot take back', () => {
    refuses(
      () => reverseRemoval(referenceCompany, 'tx-sec-opt-2-cancellation'),
      /OPT-3, the certificate for the rest, has transactions of its own/,
    )
    refuses(
      () =>
        reverseRemoval(
          withTransactions(
            acceptance({ id: 'sec-cs-6', kind: 'stock' }, 'acc', '2025-03-01'),
          ),
          'tx-sec-cs-3-repurchase',
        ),
      /CS-6, the certificate for the rest, has been accepted/,
    )
    refuses(
      () => reverseRemoval(referenceCompany, 'tx-sec-cs-1-transfer'),
      /Only a cancellation or repurchase/,
    )
  })
})

test('each typed field says why its value is refused before the ledger is read', () => {
  const problem = recordFieldProblem.bind(undefined, referenceCompany)
  assert.equal(problem('quantity', '0'), 'Shares must be a positive number')
  assert.equal(problem('quantity', '12.5'), undefined)
  assert.equal(
    problem(recordQuantity('convertible').field, '0'),
    'Amount must be a positive number',
  )
  assert.equal(
    problem('options', '1.00000000001'),
    'Shares must have at most 10 decimal places',
  )
  assert.equal(problem('shares', '1.5'), 'Shares must be a whole number')
  assert.equal(problem('price', 'free'), 'Price per share must be a number')
  assert.equal(problem('custom_id', ' '), 'New certificate ID is required')
  assert.equal(
    problem('custom_id', 'CS-1'),
    'New certificate ID must be unique. CS-1 is already in use.',
  )
  assert.equal(problem('custom_id', 'CS-99'), undefined)
})
