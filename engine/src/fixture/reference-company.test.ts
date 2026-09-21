import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { Ajv } from 'ajv'
import formats from 'ajv-formats'
import { snapshot } from '../ledger.ts'
import { referenceCompany } from './reference-company.ts'

const n = (value: { toNumber(): number } | undefined) => value?.toNumber()

describe('reference company', () => {
  test('before the plan exists, only the founders hold anything', () => {
    const s = snapshot(referenceCompany, '2023-02-01')
    assert.equal(n(s.totals.outstanding), 8_000_000)
    assert.equal(n(s.totals.fullyDiluted), 8_000_000)
    assert.deepEqual([...s.stockClasses.keys()], ['cls-common'])
    assert.equal(s.stockPlans.size, 0)
    assert.equal(n(s.holdings.get('sh-ada')?.ownership), 0.5)
  })

  test('end of the first year: RSA, two grants, two SAFEs', () => {
    const s = snapshot(referenceCompany, '2023-12-31')
    assert.equal(n(s.totals.outstanding), 8_100_000)
    assert.equal(n(s.totals.equityCompensation), 168_000)
    assert.equal(n(s.totals.convertibles.get('USD')), 750_000)
    const plan = s.stockPlans.get('plan-2023')!
    assert.equal(n(plan.awards), 168_000)
    assert.equal(n(plan.issued), 100_000)
    assert.equal(n(plan.available), 1_232_000)
    assert.equal(n(s.totals.fullyDiluted), 9_500_000)
    assert.equal(n(s.securities.get('sec-cs-3')?.vested), 25_000)
    assert.equal(n(s.securities.get('sec-cs-1')?.vested), 0)
  })

  test('the Seed round converts each SAFE into its own preferred class', () => {
    const s = snapshot(referenceCompany, '2024-06-30')
    assert.equal(s.totals.convertibles.size, 0)
    assert.equal(s.securities.get('sec-safe-1')?.status, 'converted')
    assert.equal(n(s.stockClasses.get('cls-seed')?.outstanding), 1_500_000)
    assert.equal(n(s.stockClasses.get('cls-seed-1')?.outstanding), 1_000_000)
    assert.equal(n(s.stockClasses.get('cls-seed-2')?.outstanding), 312_500)
    assert.equal(n(s.totals.outstanding), 10_912_500)
    assert.equal(n(s.totals.fullyDiluted), 12_312_500)
    assert.equal(
      s.holdings.get('sh-fern')?.ownership.toFixed(6),
      (1_000_000 / 12_312_500).toFixed(6),
    )
  })

  test('a secondary moves shares, and the balance keeps the original vesting start', () => {
    const s = snapshot(referenceCompany, '2025-06-30')
    assert.equal(s.securities.get('sec-cs-1')?.status, 'transferred')
    assert.equal(
      n(s.holdings.get('sh-ada')?.stock.get('cls-common')),
      3_950_000,
    )
    assert.equal(n(s.holdings.get('sh-ira')?.stock.get('cls-common')), 50_000)
    const balance = s.securities.get('sec-cs-5')!
    assert.equal(balance.schedule[0]?.date, '2024-01-15')
    assert.equal(n(balance.vested), 2_386_458)
    assert.equal(n(balance.unvested), 1_563_542)
  })

  test('departures return shares to the pool and leave fully diluted unchanged', () => {
    const s = snapshot(referenceCompany, '2025-06-30')
    assert.equal(s.securities.get('sec-cs-3')?.status, 'repurchased')
    assert.equal(n(s.holdings.get('sh-cleo')?.stock.get('cls-common')), 75_000)
    assert.equal(s.securities.get('sec-opt-2')?.status, 'cancelled')
    assert.equal(s.securities.get('sec-opt-3')?.status, 'exercised')
    assert.equal(n(s.holdings.get('sh-eve')?.equityCompensation), 0)
    assert.equal(n(s.holdings.get('sh-eve')?.stock.get('cls-common')), 34_000)
    const plan = s.stockPlans.get('plan-2023')!
    assert.equal(n(plan.awards), 120_000)
    assert.equal(n(plan.issued), 109_000)
    assert.equal(n(plan.available), 1_271_000)
    assert.equal(n(s.totals.outstanding), 10_921_500)
    assert.equal(n(s.totals.fullyDiluted), 12_312_500)
  })

  test('an option grant vests on its cliff schedule', () => {
    const s = snapshot(referenceCompany, '2025-06-30')
    const grant = s.securities.get('sec-opt-1')!
    assert.equal(n(grant.vested), 57_500)
    assert.equal(n(grant.unvested), 62_500)
    assert.equal(n(s.holdings.get('sh-dev')?.equityCompensationVested), 57_500)
  })

  test('ownership sums to one', () => {
    const s = snapshot(referenceCompany, '2025-06-30')
    const holders = [...s.holdings.values()].reduce(
      (total, h) => total.plus(h.ownership),
      s.totals.poolAvailable.div(s.totals.fullyDiluted),
    )
    assert.equal(holders.toFixed(10), '1.0000000000')
  })

  test('every object validates against the vendored OCF schemas', () => {
    const ajv = new Ajv({ strict: false, allErrors: true })
    formats.default(ajv)
    const byObjectType = new Map<string, string>()
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name)
        if (statSync(path).isDirectory()) walk(path)
        else if (name.endsWith('.schema.json')) {
          const schema = JSON.parse(readFileSync(path, 'utf8'))
          ajv.addSchema(schema)
          const type = schema.properties?.object_type
          for (const value of type?.const ? [type.const] : (type?.enum ?? [])) {
            byObjectType.set(value, schema.$id)
          }
        }
      }
    }
    walk(new URL('../../schema/ocf', import.meta.url).pathname)

    const objects = [
      referenceCompany.issuer,
      ...referenceCompany.stakeholders,
      ...referenceCompany.stockClasses,
      ...referenceCompany.stockPlans,
      ...referenceCompany.vestingTerms,
      ...referenceCompany.valuations,
      ...referenceCompany.financings,
      ...referenceCompany.transactions,
    ]
    for (const object of objects) {
      const validate = ajv.getSchema(byObjectType.get(object.object_type)!)
      assert.ok(validate, `no schema for ${object.object_type}`)
      assert.ok(
        validate(object),
        `${object.id}: ${ajv.errorsText(validate.errors)}`,
      )
    }
  })
})
