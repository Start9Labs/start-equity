import { compile } from 'json-schema-to-typescript'
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'

const root = new URL('../schema/ocf/', import.meta.url).pathname
const version = readFileSync(join(root, 'VERSION'), 'utf8')
  .trim()
  .replace(/^v/, '')
const out = new URL('../src/ocf/generated.ts', import.meta.url).pathname

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) yield* walk(p)
    else if (name.endsWith('.schema.json')) yield p
  }
}

// Sibling keywords beside a $ref (descriptions, mostly) make every reference
// site a distinct schema to the generator, which then emits Date1, Date2, ...
const strip = node => {
  if (Array.isArray(node)) return node.map(strip)
  if (node && typeof node === 'object') {
    if ('$ref' in node) return { $ref: node.$ref }
    return Object.fromEntries(
      Object.entries(node).map(([k, v]) => [k, strip(v)]),
    )
  }
  return node
}

const byId = new Map()
const roots = []
for (const file of walk(root)) {
  const schema = JSON.parse(readFileSync(file, 'utf8'))
  if (schema.$id.endsWith('objects/StockPlan.schema.json')) {
    schema.properties.stock_class_id.deprecated = true
  }
  byId.set(schema.$id, strip(schema))
  if (/\/(objects|files)\//.test(file) && !file.includes('/primitives/')) {
    roots.push([
      relative(root, file)
        .replace(/\.schema\.json$/, '')
        .replace(/\//g, '_'),
      schema.$id,
    ])
  }
}

const ts = await compile(
  {
    $id: `https://schema.opencaptablecoalition.com/v/${version}/All.schema.json`,
    title: 'OcfAll',
    type: 'object',
    properties: Object.fromEntries(roots.map(([key, $ref]) => [key, { $ref }])),
    additionalProperties: false,
  },
  'OcfAll',
  {
    bannerComment: `// Generated from the OCF ${version} JSON Schemas by scripts/generate-ocf-types.mjs. Do not edit.
// Copyright © 2024 Open Cap Table Coalition. This software includes material derived from
// https://github.com/Open-Cap-Table-Coalition/Open-Cap-Format-OCF/tree/v${version}/schema — see NOTICE.`,
    format: false,
    additionalProperties: false,
    strictIndexSignatures: true,
    unreachableDefinitions: true,
    customName: schema =>
      schema.$id?.match(/\/([A-Za-z0-9]+)\.schema\.json$/)?.[1],
    $refOptions: {
      resolve: {
        ocf: {
          order: 1,
          canRead: /^https:\/\/schema\.opencaptablecoalition\.com\//,
          read: file => {
            const schema = byId.get(file.url)
            if (!schema) throw new Error(`no vendored schema for ${file.url}`)
            return JSON.stringify(schema)
          },
        },
      },
    },
  },
)
writeFileSync(out, ts)
console.log(`wrote ${out}`)
