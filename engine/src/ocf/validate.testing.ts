import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { Ajv } from 'ajv'
import formats from 'ajv-formats'
import type { Package } from '../package.ts'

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

/** Asserts every object in the package validates against the vendored OCF schemas. */
export function assertValidOcf(pkg: Package): void {
  const objects = [
    pkg.issuer,
    ...pkg.stakeholders,
    ...pkg.stockClasses,
    ...pkg.stockPlans,
    ...pkg.vestingTerms,
    ...pkg.valuations,
    ...pkg.financings,
    ...pkg.transactions,
  ]
  for (const object of objects) {
    const validate = ajv.getSchema(byObjectType.get(object.object_type)!)
    assert.ok(validate, `no schema for ${object.object_type}`)
    assert.ok(
      validate(object),
      `${object.id}: ${ajv.errorsText(validate.errors)}`,
    )
  }
}
