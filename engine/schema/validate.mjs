import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Ajv } from 'ajv'
import formats from 'ajv-formats'

const ajv = new Ajv({ strict: false, allErrors: true })
formats.default(ajv)

const schemas = new Map()
const files = new Map()
const objects = new Map()
for (const entry of readdirSync(new URL('./ocf/', import.meta.url), {
  recursive: true,
  withFileTypes: true,
})) {
  if (!entry.isFile() || !entry.name.endsWith('.schema.json')) continue
  const schema = JSON.parse(
    readFileSync(join(entry.parentPath, entry.name), 'utf8'),
  )
  ajv.addSchema(schema)
  schemas.set(schema.$id, schema)
  const type = schema.properties?.file_type?.const
  if (type) files.set(type, schema)
}

// A version dispatcher names its object type only in the versions it chooses between.
const objectType = schema =>
  schema.properties?.object_type ??
  schema.anyOf?.map(({ $ref }) => objectType(schemas.get($ref))).find(Boolean)

for (const [fileType, file] of files) {
  const choice = file.properties.items?.items ?? file.properties.issuer
  const validators = new Map()
  for (const { $ref } of choice.oneOf ?? [choice]) {
    const type = objectType(schemas.get($ref))
    for (const value of type.enum ?? [type.const]) validators.set(value, $ref)
  }
  objects.set(fileType, validators)
}

const validationError = (id, value) => {
  const validate = ajv.getSchema(id)
  return validate(value) ? undefined : ajv.errorsText(validate.errors)
}

export function ocfFileError(fileType, file) {
  const schema = files.get(fileType)
  return schema
    ? validationError(schema.$id, file)
    : `no schema for ${fileType}`
}

export function ocfObjectErrors(groups) {
  return groups.flatMap(([fileType, items]) =>
    items.flatMap(object => {
      const type = object?.object_type
      const schema = objects.get(fileType)?.get(type)
      const error = schema
        ? validationError(schema, object)
        : `${fileType} cannot hold ${typeof type === 'string' ? type : 'an object with no object_type'}`
      const id = typeof object?.id === 'string' ? object.id : '(no id)'
      return error ? [`${id}: ${error}`] : []
    }),
  )
}
