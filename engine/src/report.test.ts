import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { Decimal, sum, ZERO } from './decimal.ts'
import { referenceCompany } from './fixture/reference-company.ts'
import { snapshot } from './ledger.ts'
import { withTransactions } from './package.ts'
import {
  capTableReport,
  REPORT_TABS,
  reportCsv,
  reportText,
  type ReportSheet,
} from './report.ts'

const asOf = '2026-01-01'
const report = capTableReport(referenceCompany, asOf, REPORT_TABS, asOf)
const state = snapshot(referenceCompany, asOf)
const sheet = (name: string) => report.find(s => s.name === name)!

/** The data rows of the table whose heading starts with `first`. */
function table(s: ReportSheet, first: string) {
  const start = s.rows.findIndex(
    (row, i) => s.headings.includes(i) && row[0] === first,
  )
  const header = s.rows[start]! as string[]
  const rows: ReturnType<typeof s.rows.slice> = []
  for (const row of s.rows.slice(start + 1)) {
    if (!row.length) break
    rows.push(row)
  }
  const column = (name: string) => header.indexOf(name)
  return { header, rows, column }
}

const isLedger = (name: string) =>
  ![
    'Summary Snapshot',
    'Stakeholder Snapshot',
    'Voting by SH Group',
    'Context',
    'Transactions',
  ].includes(name)

const numbers = (cells: unknown[]) =>
  sum(cells.filter((c): c is Decimal => c instanceof Decimal))

describe('the cap table report', () => {
  test('opens with OCX’s four tabs, then the ledgers and transactions', () => {
    assert.deepEqual(
      report.map(s => s.name),
      [
        'Summary Snapshot',
        'Stakeholder Snapshot',
        'Voting by SH Group',
        'Context',
        'Common Stock ledger',
        'Series Seed Preferred Stock',
        'Series Seed-1 Preferred Stock',
        'Series Seed-2 Preferred Stock',
        '2023 Equity Incentive Plan',
        'Convertibles ledger',
        'Transactions',
      ],
    )
  })

  test('the summary’s rows add up to fully diluted', () => {
    const { rows, column } = table(sheet('Summary Snapshot'), 'Share Class')
    const fd = column('Fully Diluted Shares')
    const total = rows.find(r => r[0] === 'Total')!
    assert.ok((total[fd] as Decimal).eq(state.totals.fullyDiluted))
    assert.ok(
      numbers(rows.filter(r => r[0] !== 'Total').map(r => r[fd])).eq(
        state.totals.fullyDiluted,
      ),
    )
  })

  test('each stakeholder’s fully diluted shares and the pool make the total', () => {
    const { rows, column } = table(sheet('Stakeholder Snapshot'), 'Stakeholder')
    const fd = column('Fully Diluted Shares')
    const body = rows.filter(r => r[0] !== 'Total')
    assert.ok(numbers(body.map(r => r[fd])).eq(state.totals.fullyDiluted))
    for (const row of body) {
      const name = row[0]
      const holder = referenceCompany.stakeholders.find(
        s => s.name.legal_name === name,
      )
      if (!holder) continue
      assert.ok(
        (row[fd] as Decimal).eq(state.holdings.get(holder.id)!.fullyDiluted),
      )
    }
  })

  test('the ledgers list every security once, with its outstanding quantity', () => {
    const ledgerRows = report
      .filter(s => isLedger(s.name))
      .flatMap(s => s.rows.slice(1))
    assert.equal(ledgerRows.length, state.securities.size)
    const outstanding = sum(
      [...state.securities.values()].map(s => s.outstanding),
    )
    const listed = report
      .filter(s => isLedger(s.name))
      .reduce((total, s) => {
        const col = (s.rows[0] as string[]).findIndex(h =>
          /^(Quantity Outstanding|Outstanding)$/.test(h),
        )
        return total.plus(numbers(s.rows.slice(1).map(r => r[col])))
      }, ZERO)
    assert.ok(listed.eq(outstanding))
  })

  test('as of an earlier date it leaves out what came later', () => {
    const early = capTableReport(
      referenceCompany,
      '2023-02-01',
      ['transactions', 'ledgers'],
      asOf,
    )
    const dates = sheetDates(early.find(s => s.name === 'Transactions')!)
    assert.ok(dates.every(d => d <= '2023-02-01'))
    assert.deepEqual(
      early.map(s => s.name),
      ['Common Stock ledger', 'Transactions'],
    )
  })

  test('a split changes the outstanding balance, not the recorded issuance', () => {
    const pkg = withTransactions(referenceCompany, [
      {
        id: 'split-seed',
        object_type: 'TX_STOCK_CLASS_SPLIT',
        stock_class_id: 'cls-seed',
        date: asOf,
        split_ratio: { numerator: '2', denominator: '1' },
      },
    ])
    const ledger = capTableReport(pkg, asOf, ['ledgers'], asOf).find(
      s => s.name === 'Series Seed Preferred Stock',
    )!
    const { rows, column } = table(ledger, 'Security ID')
    assert.equal(reportText(rows[0]![column('Quantity Issued')]!), '1500000')
    assert.equal(
      reportText(rows[0]![column('Quantity Outstanding')]!),
      '3000000',
    )
    assert.equal(
      reportText(rows[0]![column('Issue Value (Quantity × Price)')]!),
      '1500000',
    )
  })

  test('legacy awards keep their grant type and strike in both ledgers', () => {
    const pkg = {
      ...referenceCompany,
      transactions: referenceCompany.transactions.map(tx =>
        tx.object_type === 'TX_EQUITY_COMPENSATION_ISSUANCE' &&
        tx.security_id === 'sec-opt-1'
          ? {
              ...tx,
              object_type: 'TX_PLAN_SECURITY_ISSUANCE' as const,
              compensation_type: 'OPTION' as const,
            }
          : tx,
      ),
    }
    const sheets = capTableReport(pkg, asOf, ['ledgers', 'transactions'], asOf)
    const awards = table(
      sheets.find(s => s.name === '2023 Equity Incentive Plan')!,
      'Security ID',
    )
    const grant = awards.rows.find(r => r[0] === 'OPT-1')!
    assert.equal(grant[awards.column('Type')], 'ISO')
    assert.equal(
      reportText(grant[awards.column('Exercise or Base Price')]!),
      '0.1',
    )
    const history = table(
      sheets.find(s => s.name === 'Transactions')!,
      'Date',
    )
    const issued = history.rows.find(
      r =>
        r[history.column('Transaction')] === 'Plan security issuance' &&
        r[history.column('Stakeholder ID')] === 'sh-dev',
    )!
    assert.equal(reportText(issued[history.column('Price or Amount')]!), '0.1')
    assert.equal(issued[history.column('Currency')], 'USD')
  })

  test('R-CLASS-1 reports no cap for zero or absence and preserves recorded nonzero caps', () => {
    const caps = { 'cls-seed': '0', 'cls-seed-1': '3' }
    const pkg = {
      ...referenceCompany,
      stockClasses: referenceCompany.stockClasses.map(c =>
        Object.hasOwn(caps, c.id)
          ? {
              ...c,
              participation_cap_multiple: caps[c.id as keyof typeof caps],
            }
          : c,
      ),
    }
    const [context] = capTableReport(pkg, asOf, ['context'], asOf)
    const { rows, column } = table(context!, 'Round')
    assert.deepEqual(
      rows.map(r => [r[column('Class')], r[column('Participation Cap')]]),
      [
        ['Series Seed Preferred Stock', null],
        ['Series Seed-1 Preferred Stock', new Decimal(3)],
        ['Series Seed-2 Preferred Stock', null],
      ],
    )
    const [imported] = capTableReport(
      {
        ...pkg,
        stockClasses: pkg.stockClasses.map(c =>
          c.id === 'cls-seed' ? { ...c, participation_cap_multiple: '-1' } : c,
        ),
      },
      asOf,
      ['context'],
      asOf,
    )
    const round = table(imported!, 'Round')
    assert.deepEqual(
      round.rows[0]![round.column('Participation Cap')],
      new Decimal(-1),
    )
  })

  test('equal SAFE caps are reported as a shared amount with its currency', () => {
    const safe = referenceCompany.transactions.find(
      tx => tx.object_type === 'TX_CONVERTIBLE_ISSUANCE',
    )!
    const pkg = {
      ...referenceCompany,
      transactions: [
        safe,
        {
          ...safe,
          id: 'tx-safe-copy',
          security_id: 'safe-copy',
          custom_id: 'SAFE-copy',
        },
      ],
    }
    const [summary] = capTableReport(pkg, asOf, ['summary'], asOf)
    const { rows, column } = table(summary!, 'Security Type')
    assert.equal(rows.length, 1)
    assert.equal(reportText(rows[0]![column('Valuation Cap')]!), '5000000')
    assert.equal(rows[0]![column('Valuation Cap Currency')], 'USD')
  })

  test('transaction history keeps same-day issuances ahead of their uses', () => {
    const { rows, column } = table(sheet('Transactions'), 'Date')
    const find = (type: string, id: string) =>
      rows.findIndex(
        row =>
          row[column('Transaction')] === type &&
          row[column('Security ID')] === id,
      )
    const issued = find('Stock issuance', 'CS-4')
    const source = find('Stock transfer', 'CS-1')
    assert.ok(issued >= 0 && source > issued)
    assert.equal(rows[source]![column('Note')], '$50,000.00 in cash')
    const converted = rows[find('Convertible conversion', 'SAFE-1')]!
    assert.equal(converted[column('Quantity')], null)
    assert.equal(reportText(converted[column('Price or Amount')]!), '500000')
    assert.equal(converted[column('Currency')], 'USD')
  })

  test('a date before the first issuance still produces a ledger sheet', () => {
    const [ledger] = capTableReport(
      referenceCompany,
      '2023-01-10',
      ['ledgers'],
      asOf,
    )
    assert.deepEqual(ledger?.rows, [['No securities as of 2023-01-10']])
  })

  test('worksheet names do not begin or end with an apostrophe', () => {
    const pkg = {
      ...referenceCompany,
      stockClasses: referenceCompany.stockClasses.map(c =>
        c.id === 'cls-common'
          ? { ...c, name: "'ABCDEFGHIJKLMNOPQRSTUVWXYZabc'trailing" }
          : c,
      ),
    }
    const [ledger] = capTableReport(pkg, asOf, ['ledgers'], asOf)
    assert.equal(ledger?.name, '-ABCDEFGHIJKLMNOPQRSTUVWXYZabc-')
  })

  test('CSV keeps formula-like text literal without changing numeric cells', () => {
    assert.equal(
      reportCsv({
        name: 'x',
        headings: [],
        rows: [['+1 Partners', new Decimal('-1')]],
      }),
      "'+1 Partners,-1\r\n",
    )
  })

  test('CSV quotes what needs quoting and keeps decimals exact', () => {
    const csv = reportCsv({
      name: 'x',
      headings: [0],
      rows: [
        ['Name', 'Shares', 'Share'],
        ['Halo Partners Fund I, L.P.', new Decimal('1172607'), null],
        [
          'Say "hi"',
          new Decimal('0.4572368421'),
          { percent: new Decimal('0.123456') },
        ],
      ],
    })
    assert.equal(
      csv,
      'Name,Shares,Share\r\n"Halo Partners Fund I, L.P.",1172607,\r\n"Say ""hi""",0.4572368421,12.3456%\r\n',
    )
    assert.equal(reportText({ percent: new Decimal('1') }), '100%')
  })
})

function sheetDates(s: ReportSheet) {
  return s.rows
    .slice(3)
    .map(r => r[0])
    .filter((d): d is string => typeof d === 'string')
}
