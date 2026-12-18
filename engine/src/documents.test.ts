import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  assignDocumentPaths,
  attachmentProblem,
  documentArchive,
  documentCollectionProblem,
  documentName,
  documentsFor,
  documentsForHolder,
  matchDocument,
  referenceOf,
  targetReference,
} from './documents.ts'
import { issuerAuthorization } from './events.ts'
import { referenceCompany } from './fixture/reference-company.ts'
import { holderEquity } from './holder.ts'
import type { Document } from './ocf/index.ts'
import { assertValidOcf } from './ocf/validate.testing.ts'

const md5 = '0123456789abcdef0123456789abcdef'

const document = (
  id: string,
  path: string,
  related: Document['related_objects'],
): Document => ({
  id,
  object_type: 'DOCUMENT',
  path,
  md5,
  related_objects: related,
})

describe('documents', () => {
  test('a target resolves to the OCF reference of its object', () => {
    assert.deepEqual(
      targetReference(referenceCompany, {
        kind: 'security',
        securityId: 'sec-opt-1',
      }),
      {
        object_type: 'TX_EQUITY_COMPENSATION_ISSUANCE',
        object_id: 'tx-sec-opt-1',
      },
    )
    assert.deepEqual(targetReference(referenceCompany, { kind: 'issuer' }), {
      object_type: 'ISSUER',
      object_id: 'issuer',
    })
    assert.equal(
      targetReference(referenceCompany, {
        kind: 'stakeholder',
        stakeholderId: 'sh-zed',
      }),
      undefined,
    )
    assert.deepEqual(
      targetReference(referenceCompany, {
        kind: 'valuation',
        valuationId: 'val-2024',
      }),
      { object_type: 'VALUATION', object_id: 'val-2024' },
    )
    assert.equal(
      targetReference(referenceCompany, {
        kind: 'valuation',
        valuationId: 'val-1999',
      }),
      undefined,
    )
    assert.deepEqual(
      targetReference(referenceCompany, {
        kind: 'transaction',
        transactionId: 'tx-sec-opt-3-exercise',
      }),
      {
        object_type: 'TX_EQUITY_COMPENSATION_EXERCISE',
        object_id: 'tx-sec-opt-3-exercise',
      },
    )
    for (const transactionId of ['tx-sec-opt-1', 'tx-none'])
      assert.equal(
        targetReference(referenceCompany, {
          kind: 'transaction',
          transactionId,
        }),
        undefined,
      )
    assert.deepEqual(
      targetReference(referenceCompany, {
        kind: 'stockClass',
        stockClassId: 'cls-seed',
      }),
      { object_type: 'STOCK_CLASS', object_id: 'cls-seed' },
    )
    assert.equal(
      targetReference(referenceCompany, {
        kind: 'stockClass',
        stockClassId: 'cls-series-z',
      }),
      undefined,
    )
    assert.deepEqual(
      targetReference(referenceCompany, {
        kind: 'financing',
        financingId: 'fin-seed',
      }),
      { object_type: 'FINANCING', object_id: 'fin-seed' },
    )
    assert.equal(
      targetReference(referenceCompany, {
        kind: 'financing',
        financingId: 'fin-series-a',
      }),
      undefined,
    )
  })

  test('a file is matched by the IDs and names in its path', () => {
    const match = (path: string) => matchDocument(referenceCompany, path)
    assert.deepEqual(match('certificates/CS-3.pdf'), {
      kind: 'security',
      securityId: 'sec-cs-3',
    })
    assert.deepEqual(match('documents/83(b) elections/cs-1/election.pdf'), {
      kind: 'security',
      securityId: 'sec-cs-1',
    })
    assert.deepEqual(
      match('documents/Stakeholders/Fern Capital LP/side letter.pdf'),
      {
        kind: 'stakeholder',
        stakeholderId: 'sh-fern',
      },
    )
    assert.deepEqual(
      match('documents/Equity plans/2023 Equity Incentive Plan/plan.pdf'),
      { kind: 'plan', planId: 'plan-2023' },
    )
    assert.deepEqual(
      match(
        'documents/Stock classes/Series Seed Preferred Stock/certificate of designation.pdf',
      ),
      { kind: 'stockClass', stockClassId: 'cls-seed' },
    )
    assert.deepEqual(
      match('documents/Board approvals/2024-05-06/consent.pdf'),
      {
        kind: 'issuer',
      },
    )
    assert.deepEqual(match('valuations/409A 2024-07-15.pdf'), {
      kind: 'valuation',
      valuationId: 'val-2024',
    })
    assert.deepEqual(match('valuations/409A 2025-01-01.pdf'), {
      kind: 'issuer',
    })
    assert.deepEqual(match('documents/CS-300/notes.pdf'), { kind: 'issuer' })
  })

  test('an ambiguous class name requires an explicit attachment target', () => {
    const seed = referenceCompany.stockClasses.find(c => c.id === 'cls-seed')!
    const pkg = {
      ...referenceCompany,
      stockClasses: [
        ...referenceCompany.stockClasses,
        { ...seed, id: 'another-seed', default_id_prefix: 'OTHER-' },
      ],
    }
    const path =
      'documents/Stock classes/Series Seed Preferred Stock/charter.pdf'
    assert.equal(matchDocument(pkg, path), undefined)
    assert.deepEqual(matchDocument(pkg, `2023 Equity Incentive Plan/${path}`), {
      kind: 'plan',
      planId: 'plan-2023',
    })
  })

  test('conflicting security IDs in a path require an explicit target', () => {
    assert.equal(matchDocument(referenceCompany, 'CS-1/CS-3.pdf'), undefined)
  })

  test('multiple valuations matching a path require an explicit target', () => {
    const valuation = referenceCompany.valuations.find(
      v => v.id === 'val-2024',
    )!
    const pkg = {
      ...referenceCompany,
      valuations: [
        valuation,
        { ...valuation, id: 'val-seed-2024', stock_class_id: 'cls-seed' },
      ],
    }
    assert.equal(
      matchDocument(pkg, 'valuations/409A 2024-07-15.pdf'),
      undefined,
    )
  })

  test('an attachment must resolve to an object of the referenced type', () => {
    const certificate = document('doc-1', 'certificates/CS-3.pdf', [
      targetReference(referenceCompany, {
        kind: 'security',
        securityId: 'sec-cs-3',
      })!,
    ])
    assert.equal(attachmentProblem(referenceCompany, [certificate]), undefined)
    assert.match(
      attachmentProblem(referenceCompany, [
        {
          ...certificate,
          related_objects: [
            { object_type: 'STAKEHOLDER', object_id: 'tx-sec-cs-3' },
          ],
        },
      ])!,
      /No STAKEHOLDER tx-sec-cs-3/,
    )
    const repurchase = targetReference(referenceCompany, {
      kind: 'transaction',
      transactionId: 'tx-sec-cs-3-repurchase',
    })!
    const notice = document('doc-2', 'repurchase notice.pdf', [repurchase])
    assert.equal(attachmentProblem(referenceCompany, [notice]), undefined)
    assert.match(
      attachmentProblem(referenceCompany, [
        {
          ...notice,
          related_objects: [
            { ...repurchase, object_type: 'TX_STOCK_TRANSFER' },
          ],
        },
      ])!,
      /No TX_STOCK_TRANSFER tx-sec-cs-3-repurchase/,
    )
    const pkg = { ...referenceCompany, documents: [certificate] }
    assertValidOcf(pkg)
    assert.equal(documentName(certificate), 'CS-3.pdf')
    assert.equal(
      documentsFor(pkg, {
        object_type: 'TX_STOCK_ISSUANCE',
        object_id: 'tx-sec-cs-3',
      }).length,
      1,
    )
    assert.match(
      documentCollectionProblem([certificate, certificate])!,
      /already in use/,
    )
  })

  test('assigned paths identify the same files in OCF metadata and its companion archive', () => {
    const first = document('first', './grants/agreement.pdf', [])
    const second = {
      ...document('second', 'grants/agreement.pdf', []),
      md5: 'd'.repeat(32),
    }
    const alias = { ...first, id: 'alias', md5: first.md5.toUpperCase() }
    const remote: Document = {
      object_type: 'DOCUMENT',
      id: 'remote',
      uri: 'https://example.com/agreement.pdf',
      md5,
    }
    const added = assignDocumentPaths([first], [alias, second, remote])
    assert.deepEqual(
      added.map(doc => doc.path),
      ['grants/agreement.pdf', 'grants/agreement (2).pdf', undefined],
    )
    assert.deepEqual(
      [...documentArchive([first, ...added])].map(([path, doc]) => [
        path,
        doc.id,
      ]),
      [
        ['grants/agreement.pdf', 'first'],
        ['grants/agreement (2).pdf', 'second'],
      ],
    )
    assert.match(documentCollectionProblem([first, second])!, /same path/)
    assert.match(
      documentCollectionProblem([
        document('absolute', 'C:\\grants\\agreement.pdf', []),
      ])!,
      /Invalid document path/,
    )
  })

  test('a holder sees the documents of their own securities and record only', () => {
    const pkg = {
      ...referenceCompany,
      documents: [
        document('own', 'Securities/OPT-1/grant.pdf', [
          {
            object_type: 'TX_EQUITY_COMPENSATION_ISSUANCE',
            object_id: 'tx-sec-opt-1',
          },
        ]),
        document('record', 'Stakeholders/Dev Patel/offer.pdf', [
          { object_type: 'STAKEHOLDER', object_id: 'sh-dev' },
          {
            object_type: 'TX_EQUITY_COMPENSATION_ISSUANCE',
            object_id: 'tx-sec-opt-1',
          },
        ]),
        document('company', 'Board approvals/consent.pdf', [
          { object_type: 'ISSUER', object_id: 'issuer' },
        ]),
        document('other-type', 'Plans/supporting.pdf', [
          { object_type: 'STOCK_PLAN', object_id: 'tx-sec-opt-1' },
        ]),
        document('other', 'certificates/CS-1.pdf', [
          { object_type: 'TX_STOCK_ISSUANCE', object_id: 'tx-sec-cs-1' },
        ]),
      ],
    }
    assert.deepEqual(holderEquity(pkg, 'sh-dev', '2026-01-01')?.documents, [
      {
        id: 'own',
        name: 'grant.pdf',
        securityIds: ['sec-opt-1'],
        transactionIds: [],
        financingIds: [],
        attachedToStakeholder: false,
      },
      {
        id: 'record',
        name: 'offer.pdf',
        securityIds: ['sec-opt-1'],
        transactionIds: [],
        financingIds: [],
        attachedToStakeholder: true,
      },
    ])
  })

  test("a holder sees a document on their security's transaction exactly when they see the security's own", () => {
    const pkg = {
      ...referenceCompany,
      documents: [
        document('grant', 'grant.pdf', [
          {
            object_type: 'TX_EQUITY_COMPENSATION_ISSUANCE',
            object_id: 'tx-sec-opt-3',
          },
        ]),
        document('exercise', 'exercise notice.pdf', [
          {
            object_type: 'TX_EQUITY_COMPENSATION_EXERCISE',
            object_id: 'tx-sec-opt-3-exercise',
          },
        ]),
        document('transfer', 'stock assignment.pdf', [
          {
            object_type: 'TX_STOCK_TRANSFER',
            object_id: 'tx-sec-cs-1-transfer',
          },
        ]),
      ],
    }
    const visible = (stakeholderId: string, asOf: string) =>
      holderEquity(pkg, stakeholderId, asOf)?.documents.map(doc => [
        doc.id,
        doc.securityIds,
        doc.transactionIds,
      ])
    assert.deepEqual(visible('sh-eve', '2025-03-30'), [])
    assert.deepEqual(visible('sh-eve', '2025-03-31'), [
      ['grant', ['sec-opt-3'], []],
      ['exercise', [], ['tx-sec-opt-3-exercise']],
    ])
    assert.deepEqual(visible('sh-ada', '2025-01-01'), [
      ['transfer', [], ['tx-sec-cs-1-transfer']],
    ])
    assert.deepEqual(visible('sh-ira', '2025-01-01'), [])
    assert.deepEqual(visible('sh-cleo', '2025-03-31'), [])
    assert.deepEqual(
      documentsForHolder(pkg, 'sh-eve').map(({ doc }) => doc.id),
      ['grant', 'exercise'],
    )
  })

  test("a round's investors see its documents; class, plan and company events stay with the company", () => {
    const authorization = issuerAuthorization(
      referenceCompany,
      {
        date: '2025-07-01',
        shares: '20000000',
        boardApproval: '',
        stockholderApproval: '',
      },
      () => 'tx-authorization',
    )
    const pkg = {
      ...referenceCompany,
      transactions: [...referenceCompany.transactions, authorization],
      documents: [
        document('closing', 'Series Seed/stock purchase agreement.pdf', [
          { object_type: 'FINANCING', object_id: 'fin-seed' },
        ]),
        document('charter', 'Board approvals/charter amendment.pdf', [
          referenceOf(authorization),
        ]),
        document('pool-return', 'Plans/return to pool.pdf', [
          {
            object_type: 'TX_STOCK_PLAN_RETURN_TO_POOL',
            object_id: 'tx-sec-cs-3-return',
          },
        ]),
        document('designation', 'Series Seed/designation.pdf', [
          { object_type: 'STOCK_CLASS', object_id: 'cls-seed' },
        ]),
      ],
    }
    assertValidOcf(pkg)
    assert.equal(attachmentProblem(pkg, pkg.documents), undefined)
    const visible = (stakeholderId: string, asOf: string) =>
      holderEquity(pkg, stakeholderId, asOf)?.documents.map(doc => [
        doc.id,
        doc.financingIds,
      ])
    assert.deepEqual(visible('sh-halo', '2024-05-31'), [])
    assert.deepEqual(visible('sh-halo', '2026-01-01'), [
      ['closing', ['fin-seed']],
    ])
    assert.deepEqual(visible('sh-gale', '2026-01-01'), [
      ['closing', ['fin-seed']],
    ])
    assert.deepEqual(visible('sh-ada', '2026-01-01'), [])
    assert.deepEqual(visible('sh-cleo', '2026-01-01'), [])
    assert.deepEqual(documentsForHolder(pkg, 'sh-cleo'), [])
    assert.deepEqual(
      documentsForHolder(pkg, 'sh-gale').map(({ doc, financings }) => [
        doc.id,
        financings,
      ]),
      [['closing', [{ id: 'fin-seed', securityIds: ['sec-ps2-1'] }]]],
    )
    assert.deepEqual(
      holderEquity(pkg, 'sh-halo', '2026-01-01')?.securities.map(
        s => s.financing,
      ),
      [{ id: 'fin-seed', name: 'Series Seed' }],
    )
  })
})
