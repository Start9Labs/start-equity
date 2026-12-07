import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { assertValidOcf } from '../../ocf/validate.testing.ts'
import { EngineError } from '../../package.ts'
import {
  CellError,
  importPulley,
  surveyPulley,
  type Cell,
  type PulleySettings,
  type Row,
  type Sheet,
  type Workbook,
} from './index.ts'

// A synthetic company laid out like Pulley's export: real headers, invented people and numbers.

type Value = string | number | undefined

const letter = (index: number): string =>
  index < 26
    ? String.fromCharCode(65 + index)
    : letter(Math.floor(index / 26) - 1) + letter(index % 26)

const cell = (value: Value): Cell | undefined => {
  if (value === undefined || value === '') return undefined
  if (typeof value === 'number') return { number: String(value) }
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return { date: value }
  if (value.startsWith('=')) return { formula: value.slice(1) }
  return { text: value }
}

const row = (number: number, cells: Record<string, Value>): Row => ({
  row: number,
  cells: Object.fromEntries(
    Object.entries(cells).flatMap(([k, v]) => {
      const c = cell(v)
      return c ? [[k, c]] : []
    }),
  ),
})

const sheet = (
  name: string,
  headers: string[],
  records: Record<string, Value>[],
  extra: Row[] = [],
): Sheet => {
  for (const record of records) {
    for (const key of Object.keys(record)) {
      if (!headers.includes(key)) throw new Error(`${name}: no header ${key}`)
    }
  }
  const byHeader = (record: Record<string, Value>) =>
    Object.fromEntries(headers.map((h, i) => [letter(i), record[h]]))
  return {
    name,
    rows: [
      ...extra.filter(r => r.row < 4),
      row(4, byHeader(Object.fromEntries(headers.map(h => [h, h])))),
      ...records.map((r, i) => row(5 + i, byHeader(r))),
      row(5 + records.length + 1, { A: 'Total' }),
      ...extra.filter(r => r.row > 4),
    ],
  }
}

const STOCK = [
  'Certificate ID',
  'Stakeholder Name',
  'Issue Date',
  'Shares Issued',
  'Shares Outstanding',
  'Ownership Percentage',
  'Price Per Share',
  'Vesting Start Date',
  'Vesting Schedule',
  'Shares Vested',
  'Shares Unvested',
  'Capital Contribution',
  'Debt Cancelled',
  'Value of IP Contribution',
  'Last Repurchase Date',
  'Shares Subject to Repurchase (Unvested)',
  'Shares Repurchased',
  'Repurchase Date',
  'Amount Paid for Repurchase',
  'Shares Transferred',
  'Transfer Date',
  'Transferred To',
  'Amount Paid for Transfer',
  'Transfer Reason',
  'Shares Cancelled',
  'Cancellation Date',
  'Cancellation Reason',
  'Converted From',
  'Conversion Date',
  'Source',
  'Federal Exemption',
  'State Exemption',
  'Domicile - Region of Residence',
  'Rule 144 Date',
  'Board Approval Date',
  'Equity Plan Name',
  'Acceleration',
  'Acceleration Provisions',
  'Documents',
  'Comments',
]

const PLAN = [
  'Certificate ID',
  'Stakeholder Name',
  'Grant Date',
  'Expiration Date',
  'Equity Plan',
  'Grant Type',
  'Exercise Price',
  'Granted',
  'Outstanding',
  'Vested',
  'Shares Repurchased',
  'Vested Outstanding',
  'Unvested',
  'Vested Exercised/Settled',
  'Unvested Exercised',
  'Exercised/Settled',
  'Dates of Exercise/Settlements',
  'Termination & Cancellation Events',
  'Amount Cancelled',
  'Date of Cancellation',
  'Cancellation Reason',
  'Reallocated Cancelled Equity',
  'Termination Date',
  'Domicile - Region of Residence',
  'Board Approval Date',
  'Share Class Name',
  'Vesting Schedule',
  'Vesting Start Date',
  'Early Exercise',
  'Federal Exemption',
  'State Exemption',
  'Acceleration',
  'Acceleration Provisions',
  'Documents',
  'Comments',
  'Transfer Reason',
  'Voluntary Termination',
  'Involuntary Termination',
  'Termination With Cause',
  'Death',
  'Disability',
  'Retirement',
]

const CONVERTIBLES = [
  'Convertible ID',
  'Stakeholder',
  'Grant Date',
  'Principal Issued',
  'Principal Outstanding',
  'Interest Rate',
  'Interest',
  'Interest Outstanding',
  'Total',
  'Total Outstanding',
  'Valuation Cap',
  'Conversion Discount',
  'MFN',
  'MFN Date',
  'Converted Date',
  'Converted To',
  'Maturity Date',
  'Cancellation Date',
  'Cancellation Reason',
  'Federal Exemption',
  'State Exemption',
  'Domicile - Region of Residence',
  'Status',
  'Conversion Type',
  'Documents',
  'Comments',
]

const OWNERSHIP = [
  'Stakeholder External ID',
  'Stakeholder',
  'Stakeholder Type',
  'Common',
  'Series Seed 1',
  'Series Seed',
  'Issued and Outstanding',
  'Issued and Outstanding % Ownership',
  '2022 Stock Incentive Plan',
  'Awards Issued Outside of a Plan',
  'Fully Diluted',
  'Fully Diluted % Ownership',
]

const STAKEHOLDERS = [
  'Name',
  'External ID',
  'Email',
  'Type',
  'Relationship',
  'Address',
  'City',
  'Zip Code',
  'State',
  'Country',
  'Termination Date',
  'SSN',
  'Comments',
]

const PLAN_NAME = '2022 Stock Incentive Plan'
const CLIFF = '1/48 monthly, 25% vest at 12 month cliff'

function capTable(): Workbook {
  return {
    sheets: [
      {
        name: 'Summary',
        rows: [
          row(1, { A: 'Example Robotics, Inc. Summary Capitalization Table' }),
          row(4, {
            F: 'Authorized',
            G: 'Issued and Outstanding',
            H: 'Available Shares',
          }),
          row(5, { A: 'Stock' }),
          row(6, { B: 'Common Stock classes' }),
          row(7, { C: 'Common', F: 10000000, G: 4100000, H: '=(F7-G7)' }),
          row(9, { B: 'Preferred Stock classes' }),
          row(10, { C: 'Series Seed 1', F: 125000, G: 125000 }),
          row(11, { C: 'Series Seed', F: 600000, G: 500000 }),
          row(17, { A: 'Total Stock', G: '=SUM(G7:G14)' }),
          row(19, { A: 'SAFEs and Convertibles' }),
          row(24, { A: PLAN_NAME }),
          row(25, { B: 'Plan Size', F: 1000000 }),
          row(27, { B: 'Stock Options' }),
          row(28, { C: 'Options Exercised', G: 0 }),
          row(29, { C: 'Options Outstanding', G: 48000 }),
          row(31, { B: 'Restricted Stock' }),
          row(32, { C: 'Restricted Stock Awards Outstanding', G: 100000 }),
          row(35, { B: 'Shares Available', G: 852000 }),
          row(51, { A: 'Total Fully Diluted Shares', G: '=SUM(G17,G29)' }),
        ],
      },
      sheet(
        'Ownership',
        OWNERSHIP,
        [
          {
            Stakeholder: 'Ada Chen',
            'Stakeholder Type': 'Founder',
            Common: 4000000,
            'Fully Diluted': '=(4000000)',
          },
          {
            Stakeholder: 'Ben Okafor',
            'Stakeholder Type': 'Ex-Employee',
            Common: 60000,
            'Fully Diluted': '=(60000)',
          },
          {
            Stakeholder: 'Ira Stone',
            'Stakeholder Type': 'Employee',
            Common: 40000,
            [PLAN_NAME]: 48000,
            'Fully Diluted': '=(88000)',
          },
          {
            Stakeholder: 'Fern Capital LP',
            'Stakeholder Type': 'Investor',
            'Series Seed 1': 125000,
            'Fully Diluted': '=(125000)',
          },
          {
            Stakeholder: 'Gale Ventures LLC',
            'Stakeholder Type': 'Investor',
            'Series Seed': 500000,
            'Fully Diluted': '=(500000)',
          },
          { Stakeholder: `${PLAN_NAME} Available`, 'Fully Diluted': 852000 },
        ],
        [
          row(1, { A: 'Example Robotics, Inc.', H: 'Report name:' }),
          row(2, { H: 'As of Date:', I: '11/10/2026' }),
        ],
      ),
      sheet('CS-Common', STOCK, [
        {
          'Certificate ID': 'CS-1',
          'Stakeholder Name': 'Ada Chen',
          'Issue Date': '2023-01-01',
          'Shares Issued': 4000000,
          'Shares Outstanding': 4000000,
          'Price Per Share': 0.00001,
          'Vesting Start Date': '2023-01-01',
          'Vesting Schedule': '4y monthly',
          'Shares Vested': 3833333,
          'Shares Unvested': 166667,
          'Federal Exemption': 'Section 4(a)(2)',
        },
        {
          'Certificate ID': 'CS-2',
          'Stakeholder Name': 'Ben Okafor',
          'Issue Date': '2022-03-01',
          'Shares Issued': 200000,
          'Shares Outstanding': 0,
          'Price Per Share': 0.01,
          'Vesting Start Date': '2022-03-01',
          'Vesting Schedule': CLIFF,
          'Shares Vested': 0,
          'Shares Unvested': 0,
          'Shares Repurchased': 100000,
          'Repurchase Date': '2024-03-15',
          'Amount Paid for Repurchase': 1000,
          'Shares Cancelled': 200000,
          'Cancellation Date': '2024-03-15',
          'Cancellation Reason': 'Buyback',
          'Equity Plan Name': PLAN_NAME,
          'Federal Exemption': 'Rule 701',
        },
        {
          'Certificate ID': 'CS-3',
          'Stakeholder Name': 'Ben Okafor',
          'Issue Date': '2024-03-20',
          'Shares Issued': 100000,
          'Shares Outstanding': 0,
          'Price Per Share': 0.01,
          'Vesting Schedule': 'Custom - See RSA for details',
          'Shares Vested': 0,
          'Shares Unvested': 0,
          'Shares Transferred': 100000,
          'Transferred To': 'CS-4, CS-5',
          'Shares Cancelled': 100000,
          'Cancellation Date': '2025-06-01',
          'Cancellation Reason': 'Transfer',
          Source: 'Repurchased from CS-2',
          'Equity Plan Name': PLAN_NAME,
        },
        {
          'Certificate ID': 'CS-4',
          'Stakeholder Name': 'Ira Stone',
          'Issue Date': '2025-06-01',
          'Shares Issued': 40000,
          'Shares Outstanding': 40000,
          'Price Per Share': 0.5,
          'Vesting Schedule': 'Fully vested',
          'Shares Vested': 40000,
          'Shares Unvested': 0,
          'Amount Paid for Transfer': 20000,
          'Transfer Reason': 'Secondary Sale',
          Source: 'Transferred from CS-3',
          'Equity Plan Name': PLAN_NAME,
        },
        {
          'Certificate ID': 'CS-5',
          'Stakeholder Name': 'Ben Okafor',
          'Issue Date': '2025-06-03',
          'Shares Issued': 60000,
          'Shares Outstanding': 60000,
          'Price Per Share': 0.01,
          'Vesting Schedule': 'Fully vested',
          'Shares Vested': 60000,
          'Shares Unvested': 0,
          Source: 'Transferred from CS-3',
          'Equity Plan Name': PLAN_NAME,
        },
      ]),
      sheet('SS1-Series Seed 1', STOCK, [
        {
          'Certificate ID': 'SS1-1',
          'Stakeholder Name': 'Fern Capital LP',
          'Issue Date': '2024-01-15',
          'Shares Issued': 125000,
          'Shares Outstanding': 125000,
          'Price Per Share': 2,
          'Vesting Schedule': 'Fully vested',
          'Shares Vested': 125000,
          'Shares Unvested': 0,
          'Debt Cancelled': 250000,
          'Converted From': 'SAFE-1',
          'Conversion Date': '2024-01-15',
        },
      ]),
      sheet('SS-Series Seed', STOCK, [
        {
          'Certificate ID': 'SS-1',
          'Stakeholder Name': 'Gale Ventures LLC',
          'Issue Date': '2024-01-15',
          'Shares Issued': 500000,
          'Shares Outstanding': 500000,
          'Price Per Share': 2.5,
          'Vesting Schedule': 'Fully vested',
          'Shares Vested': 500000,
          'Shares Unvested': 0,
          'Capital Contribution': 1250000,
          'Federal Exemption': 'Reg D - 506(b)',
        },
      ]),
      sheet(
        PLAN_NAME,
        PLAN,
        [
          {
            'Certificate ID': 'CS-2',
            'Stakeholder Name': 'Ben Okafor',
            'Grant Date': '2022-03-01',
            'Equity Plan': PLAN_NAME,
            'Grant Type': 'RSA',
            Granted: 200000,
            'Share Class Name': 'Common',
            'Vesting Schedule': CLIFF,
          },
          {
            'Certificate ID': 'CS-3',
            'Stakeholder Name': 'Ben Okafor',
            'Grant Date': '2024-03-20',
            'Equity Plan': PLAN_NAME,
            'Grant Type': 'RSA',
            Granted: 100000,
            'Share Class Name': 'Common',
            'Vesting Schedule': 'Custom - See RSA for details',
          },
          {
            'Certificate ID': 'O-1',
            'Stakeholder Name': 'Ira Stone',
            'Grant Date': '2024-06-01',
            'Expiration Date': '2034-06-01',
            'Equity Plan': PLAN_NAME,
            'Grant Type': 'ISO',
            'Exercise Price': 0.2,
            Granted: 48000,
            Outstanding: 48000,
            Vested: 29000,
            Unvested: 19000,
            'Share Class Name': 'Common',
            'Vesting Schedule': CLIFF,
            'Vesting Start Date': '2024-06-01',
          },
          {
            'Certificate ID': 'O-2',
            'Stakeholder Name': 'Ben Okafor',
            'Grant Date': '2023-03-01',
            'Expiration Date': '2033-03-01',
            'Equity Plan': PLAN_NAME,
            'Grant Type': 'NSO',
            'Exercise Price': 0.1,
            Granted: 24000,
            Outstanding: 0,
            'Amount Cancelled': 24000,
            'Date of Cancellation': '2024-03-15',
            'Cancellation Reason': 'Termination',
            'Share Class Name': 'Common',
            'Vesting Schedule': CLIFF,
            'Vesting Start Date': '2023-03-01',
          },
        ],
        [
          row(14, { A: `Summary of ${PLAN_NAME}` }),
          row(16, { A: 'Authorized Shares', C: 1000000 }),
          row(18, { A: 'Repurchased', C: 100000 }),
          row(20, { A: 'Available for Issuance', C: 852000 }),
        ],
      ),
      sheet('Convertibles', CONVERTIBLES, [
        {
          'Convertible ID': 'SAFE-1',
          Stakeholder: 'Fern Capital LP',
          'Grant Date': '2023-05-01',
          'Principal Issued': 250000,
          'Principal Outstanding': 0,
          'Valuation Cap': 5000000,
          'Conversion Discount': 0.2,
          MFN: 'No',
          'Converted Date': '2024-01-15',
          'Converted To': 'SS1-1',
          'Cancellation Date': '2024-01-15',
          'Cancellation Reason': 'Conversion',
          'Federal Exemption': 'Reg D - 506(b)',
          Status: 'Converted',
          'Conversion Type': 'Post-Money',
        },
      ]),
      sheet(
        'Voting Ownership',
        ['Stakeholder Name', 'Votes', 'Voting Ownership Percentage'],
        [
          { 'Stakeholder Name': 'Ada Chen', Votes: 4000000 },
          { 'Stakeholder Name': 'Ben Okafor', Votes: 60000 },
          { 'Stakeholder Name': 'Ira Stone', Votes: 40000 },
          { 'Stakeholder Name': 'Fern Capital LP', Votes: 125000 },
          { 'Stakeholder Name': 'Gale Ventures LLC', Votes: 500000 },
        ],
      ),
    ],
  }
}

const stakeholderBook = (): Workbook => ({
  sheets: [
    sheet('Stakeholders', STAKEHOLDERS, [
      {
        Name: 'Ada Chen',
        Email: 'ada@example.com',
        Type: 'Individual',
        Relationship: 'Founder',
      },
      {
        Name: 'Ben Okafor',
        Type: 'Individual',
        Relationship: 'Ex-Employee',
        'Termination Date': '2024-03-15',
      },
      {
        Name: 'Ira Stone',
        Type: 'Individual',
        Relationship: 'Employee',
        Country: 'US',
        SSN: '000-00-0000',
      },
      {
        Name: 'Fern Capital LP',
        Type: 'Institution',
        Relationship: 'Investor',
      },
      {
        Name: 'Gale Ventures LLC',
        Type: 'Institution',
        Relationship: 'Investor',
      },
    ]),
  ],
})

const settings = (): PulleySettings => ({
  currency: 'USD',
  issuer: {
    formation_date: '2022-01-01',
    country_of_formation: 'US',
    country_subdivision_of_formation: 'DE',
  },
  stockClasses: {
    Common: { seniority: '1', votes_per_share: '1' },
    'Series Seed 1': { seniority: '2', votes_per_share: '1' },
    'Series Seed': { seniority: '2', votes_per_share: '1' },
  },
  stockPlans: {
    [PLAN_NAME]: { default_cancellation_behavior: 'RETURN_TO_POOL' },
  },
  convertibleSeniority: 1,
  schedules: {
    '4y monthly': { type: 'monthly', months: 48 },
    [CLIFF]: {
      type: 'monthly',
      months: 36,
      cliff: { months: 12, portion: { numerator: '1', denominator: '4' } },
    },
    'Fully vested': { type: 'immediate' },
    'Custom - See RSA for details': { type: 'immediate' },
  },
})

const edit = (
  book: Workbook,
  sheetName: string,
  key: string,
  column: string,
  value: Value,
) => {
  const target = book.sheets.find(s => s.name === sheetName)!
  const header = target.rows.find(r => r.row === 4)!
  const letterOf = Object.entries(header.cells).find(
    ([, c]) => 'text' in c && c.text === column,
  )![0]
  const line = target.rows.find(r =>
    Object.values(r.cells).some(c => 'text' in c && c.text === key),
  )!
  const c = cell(value)
  if (c) line.cells[letterOf] = c
  else delete line.cells[letterOf]
  return book
}

describe('surveyPulley', () => {
  test('lists what the settings must describe', () => {
    assert.deepEqual(surveyPulley(capTable()), {
      legalName: 'Example Robotics, Inc.',
      asOf: '2026-11-10',
      stockClasses: ['Common', 'Series Seed 1', 'Series Seed'],
      stockPlans: [PLAN_NAME],
      schedules: [
        '4y monthly',
        CLIFF,
        'Custom - See RSA for details',
        'Fully vested',
      ],
    })
  })
})

describe('importPulley', () => {
  test('ties out against every figure Pulley reports', () => {
    const result = importPulley(capTable(), stakeholderBook(), settings())
    assert.equal(result.asOf, '2026-11-10')
    assert.deepEqual(
      result.checks.filter(c => !c.ok),
      [],
    )
    assert.ok(result.checks.length > 40)
    assertValidOcf(result.package)
    assert.deepEqual(result.adjustments, [
      "CS-3: issued 2024-03-15, the date of CS-2's repurchase (Pulley records 2024-03-20)",
      "CS-5: issued 2025-06-01, the date of CS-3's transfer (Pulley records 2025-06-03)",
    ])
  })

  test('replays repurchases, transfers and conversions with their balances', () => {
    const { transactions } = importPulley(
      capTable(),
      stakeholderBook(),
      settings(),
    ).package
    const byId = new Map(transactions.map(tx => [tx.id, tx]))
    assert.deepEqual(byId.get('tx-cs-2-repurchase'), {
      id: 'tx-cs-2-repurchase',
      object_type: 'TX_STOCK_REPURCHASE',
      security_id: 'sec-cs-2',
      date: '2024-03-15',
      quantity: '100000',
      price: { amount: '0.01', currency: 'USD' },
      consideration_text: '1000 USD in total',
      balance_security_id: 'sec-cs-3',
    })
    assert.deepEqual(byId.get('tx-cs-3-transfer'), {
      id: 'tx-cs-3-transfer',
      object_type: 'TX_STOCK_TRANSFER',
      security_id: 'sec-cs-3',
      date: '2025-06-01',
      quantity: '40000',
      resulting_security_ids: ['sec-cs-4'],
      balance_security_id: 'sec-cs-5',
      consideration_text: 'CS-4: 20000 USD',
    })
    assert.deepEqual(
      (byId.get('tx-safe-1-conversion') as { resulting_security_ids: string[] })
        .resulting_security_ids,
      ['sec-ss1-1'],
    )
  })

  test('reports a figure that does not tie out', () => {
    const book = edit(capTable(), 'Ownership', 'Ada Chen', 'Common', 3999999)
    const failing = importPulley(
      book,
      stakeholderBook(),
      settings(),
    ).checks.filter(c => !c.ok)
    assert.deepEqual(failing, [
      {
        label: 'Ownership Ada Chen: Common',
        pulley: '3999999',
        ours: '4000000',
        ok: false,
      },
    ])
  })

  test('a wrong schedule shows in the vested figures', () => {
    const wrong = settings()
    wrong.schedules[CLIFF] = { type: 'monthly', months: 36 }
    const failing = importPulley(
      capTable(),
      stakeholderBook(),
      wrong,
    ).checks.filter(c => !c.ok)
    assert.deepEqual(
      failing.map(c => c.label),
      [`${PLAN_NAME} O-1: vested`, `${PLAN_NAME} O-1: unvested`],
    )
  })

  test('names every schedule it needs defined', () => {
    const none = settings()
    none.schedules = {}
    assert.throws(
      () => importPulley(capTable(), stakeholderBook(), none),
      new EngineError(
        `define these vesting schedules: "4y monthly", "${CLIFF}", "Custom - See RSA for details", "Fully vested"`,
      ),
    )
  })

  test('offers the stakeholder types for any unusable Type', () => {
    for (const value of [undefined, 'Other', '=A1']) {
      const book = edit(
        stakeholderBook(),
        'Stakeholders',
        'Ben Okafor',
        'Type',
        value,
      )
      assert.throws(
        () => importPulley(capTable(), book, settings()),
        (error: unknown) =>
          error instanceof CellError &&
          error.cell.column === 'Type' &&
          error.input.type === 'choice' &&
          error.input.options.join() === 'Individual,Institution',
      )
    }
  })

  test('refuses an implausible date until it is corrected', () => {
    const book = edit(
      capTable(),
      PLAN_NAME,
      'O-2',
      'Date of Cancellation',
      '0204-03-15',
    )
    assert.throws(
      () => importPulley(book, stakeholderBook(), settings()),
      new EngineError(
        `${PLAN_NAME} O-2, Date of Cancellation: 0204-03-15 is not a plausible date; correct it`,
      ),
    )
    assert.throws(
      () => importPulley(book, stakeholderBook(), settings()),
      (error: unknown) =>
        error instanceof CellError &&
        error.cell.sheet === PLAN_NAME &&
        error.cell.key === 'O-2' &&
        error.cell.column === 'Date of Cancellation' &&
        error.input.type === 'date',
    )
    const fixed = settings()
    fixed.corrections = [
      {
        sheet: PLAN_NAME,
        key: 'O-2',
        column: 'Date of Cancellation',
        value: '2024-03-15',
      },
    ]
    assert.deepEqual(
      importPulley(book, stakeholderBook(), fixed).checks.filter(c => !c.ok),
      [],
    )
  })

  test('refuses a repurchase amount that is not an exact price per share', () => {
    const book = edit(
      capTable(),
      'CS-Common',
      'CS-2',
      'Amount Paid for Repurchase',
      1000.0000000000001,
    )
    assert.throws(
      () => importPulley(book, stakeholderBook(), settings()),
      /CS-2, Amount Paid for Repurchase: 1000\.0000000000001 for 100000 shares is not an exact price per share/,
    )
  })

  test('refuses a transfer whose certificates disagree', () => {
    const book = edit(capTable(), 'CS-Common', 'CS-3', 'Transferred To', 'CS-4')
    assert.throws(
      () => importPulley(book, stakeholderBook(), settings()),
      /CS-3, Transferred To: CS-4 are not the certificates transferred from it \(CS-4, CS-5\)/,
    )
  })

  test('refuses a holder missing from the stakeholder export', () => {
    const book = stakeholderBook()
    book.sheets[0]!.rows = book.sheets[0]!.rows.filter(
      r =>
        !Object.values(r.cells).some(
          c => 'text' in c && c.text === 'Ira Stone',
        ),
    )
    assert.throws(
      () => importPulley(capTable(), book, settings()),
      /"Ira Stone" is not in the stakeholder export/,
    )
  })
})
