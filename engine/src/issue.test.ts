import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { referenceCompany } from './fixture/reference-company.ts'
import { holderEquity } from './holder.ts'
import {
  acceptAtIssuance,
  acceptance,
  nextCustomId,
  retraction,
  unaccepted,
} from './issue.ts'
import { canOfferRetraction, snapshot } from './ledger.ts'
import type { Transaction } from './ocf/index.ts'
import { assertValidOcf } from './ocf/validate.testing.ts'
import { EngineError, type Package } from './package.ts'
import { transferStock } from './record.ts'

const withTransactions = (...transactions: Transaction[]): Package => ({
  ...referenceCompany,
  transactions: [...referenceCompany.transactions, ...transactions],
})

test('the next custom ID skips the ones in use', () => {
  assert.equal(nextCustomId(referenceCompany, 'CS-'), 'CS-8')
  assert.equal(nextCustomId(referenceCompany, 'W-'), 'W-1')
})

describe('acceptance and retraction', () => {
  const opt = { id: 'sec-opt-1', kind: 'equity_compensation' } as const

  test('an acceptance records its date on the security', () => {
    const pkg = withTransactions(acceptance(opt, 'acc', '2023-07-02'))
    assertValidOcf(pkg)
    assert.equal(
      snapshot(pkg, '2023-07-01').securities.get(opt.id)?.accepted,
      undefined,
    )
    assert.equal(
      snapshot(pkg, '2024-01-01').securities.get(opt.id)?.accepted,
      '2023-07-02',
    )
  })

  test('a recorded decision ends the acceptance task before its effective date', () => {
    const asOf = '2023-07-01'
    const view = (pkg: Package) =>
      holderEquity(pkg, 'sh-dev', asOf)?.securities.find(s => s.id === opt.id)
    assert.equal(view(referenceCompany)?.awaitingAcceptance, true)
    for (const decision of [
      acceptance(opt, 'acc', '2023-07-02'),
      retraction(opt, 'ret', '2023-07-02', 'Issued to the wrong person'),
    ]) {
      const pkg = withTransactions(decision)
      const security = view(pkg)
      assert.equal(security?.status, 'outstanding')
      assert.equal(security?.accepted, null)
      assert.equal(security?.awaitingAcceptance, false)
      assert.equal(canOfferRetraction(pkg, snapshot(pkg, asOf), opt.id), false)
    }
  })

  test('a security is accepted once', () => {
    const pkg = withTransactions(
      acceptance(opt, 'acc-1', '2023-07-02'),
      acceptance(opt, 'acc-2', '2023-07-03'),
    )
    assert.throws(() => snapshot(pkg, '2024-01-01'), EngineError)
  })

  test('an unaccepted security can be retracted, an accepted one cannot', () => {
    const retracted = withTransactions(
      retraction(opt, 'ret', '2023-07-02', 'Issued to the wrong person'),
    )
    assertValidOcf(retracted)
    const s = snapshot(retracted, '2024-01-01')
    assert.equal(s.securities.get(opt.id)?.status, 'retracted')
    assert.equal(s.holdings.get('sh-dev')?.equityCompensation.toFixed(), '0')

    const accepted = withTransactions(
      acceptance(opt, 'acc', '2023-07-02'),
      retraction(opt, 'ret', '2023-07-03', 'Too late'),
    )
    assert.throws(
      () => snapshot(accepted, '2024-01-01'),
      /can only be cancelled/,
    )
  })

  test('R-ACCEPT-3: a security that has given up shares cannot be retracted', () => {
    const cs2 = { id: 'sec-cs-2', kind: 'stock' as const }
    const transferred = transferStock(
      referenceCompany,
      'sec-cs-2',
      {
        date: '2025-01-15',
        stakeholderId: 'sh-ira',
        quantity: '100000',
        price: '1.00',
        customId: 'CS-9',
        consideration: '',
      },
      (
        n => () =>
          `transfer-${++n}`
      )(0),
    )
    const before = snapshot(referenceCompany, '2025-01-14')
    assert.equal(canOfferRetraction(referenceCompany, before, cs2.id), true)
    const withTransfer = withTransactions(...transferred)
    for (const date of ['2025-01-14', '2025-12-31'] as const) {
      const state = snapshot(withTransfer, date)
      assert.equal(state.securities.get(cs2.id)?.status, 'outstanding')
      assert.equal(canOfferRetraction(withTransfer, state, cs2.id), false)
    }
    for (const [date, error] of [
      ['2025-01-14', /security sec-cs-2 was retracted/],
      ['2025-02-01', /sec-cs-2 has already given up/],
    ] as const) {
      const pkg = withTransactions(
        ...transferred,
        retraction(cs2, 'ret', date, 'Issued in error'),
      )
      assert.throws(() => snapshot(pkg, '2025-12-31'), error)
    }
  })
})

describe('accepting history at import', () => {
  test('every unaccepted security is accepted on its issue date', () => {
    const before = unaccepted(referenceCompany).length
    assert.ok(before > 0)
    const pkg = acceptAtIssuance(referenceCompany)
    assertValidOcf(pkg)
    assert.equal(unaccepted(pkg).length, 0)
    const s = snapshot(pkg, '2026-01-01')
    for (const security of s.securities.values()) {
      assert.equal(security.accepted, security.date, security.id)
    }
    assert.deepEqual(acceptAtIssuance(pkg), pkg)
  })

  test('one already accepted or retracted is left alone', () => {
    const opt = { id: 'sec-opt-1', kind: 'equity_compensation' } as const
    const cs = { id: 'sec-cs-7', kind: 'stock' } as const
    const pkg = acceptAtIssuance(
      withTransactions(
        acceptance(opt, 'sec-opt-1-acceptance', '2023-08-01'),
        retraction(cs, 'ret', '2025-07-01', 'Issued in error'),
      ),
    )
    const s = snapshot(pkg, '2026-01-01')
    assert.equal(s.securities.get(opt.id)?.accepted, '2023-08-01')
    assert.equal(s.securities.get(cs.id)?.status, 'retracted')
    assert.equal(
      pkg.transactions.filter(tx => tx.id.startsWith('sec-opt-1-acceptance'))
        .length,
      1,
    )
  })
})
