import {
  TEMPLATE_FOLDER,
  client,
  list,
  object,
  SigningError,
  templatesOr,
  text,
  type DocumentStatus,
  type SigningService,
} from './service.ts'

const PAGE = 100
const MAX_PAGES = 20

/** Documenso's API v2, whose documents and templates are both envelopes. */
export function documenso(address: string, apiKey: string): SigningService {
  const api = client('Documenso', address, { authorization: apiKey })
  const envelope = async (id: string) =>
    object(await api.json('GET', `/api/v2/envelope/${encodeURIComponent(id)}`))

  const status = async (documentId: string): Promise<DocumentStatus> => {
    const found = await envelope(documentId)
    switch (found['status']) {
      case 'COMPLETED':
        return { state: 'signed', on: text(found['completedAt']).slice(0, 10) }
      case 'REJECTED':
      case 'CANCELLED':
        return { state: 'declined' }
      case 'PENDING':
      case 'DRAFT':
        return {
          state: 'pending',
          signed: list(found['recipients']).filter(
            r => r['role'] !== 'CC' && r['signingStatus'] === 'SIGNED',
          ).length,
        }
      default:
        throw api.unexpected()
    }
  }

  const template = async (id: string) => {
    const found = await envelope(id)
    if (found['type'] !== 'TEMPLATE')
      throw new SigningError('Documenso has no such template')
    return {
      id,
      name: text(found['title']),
      fields: list(found['fields'])
        .filter(field => field['type'] === 'TEXT')
        .map(field => {
          const meta = object(field['fieldMeta'])
          return {
            id: text(field['id']),
            name: text(meta['label']) || `Text field ${text(field['id'])}`,
            signerId: text(field['recipientId']),
            // Documenso crops unless a field says otherwise.
            crops: !['auto', 'horizontal', 'vertical'].includes(
              text(meta['overflow']),
            ),
          }
        }),
      signers: list(found['recipients'])
        .filter(recipient => recipient['role'] !== 'CC')
        .map(recipient => {
          const email = text(recipient['email'])
          return {
            id: text(recipient['id']),
            name: text(recipient['name']) || email || 'Signer',
            // What Documenso fills in for a role without a fixed person.
            email: /^recipient\.\d+@documenso\.com$/.test(email)
              ? null
              : email || null,
            ...(recipient['role'] !== 'SIGNER' && {
              requiresSignature: false as const,
            }),
          }
        }),
    }
  }

  const labelOf = (field: Record<string, unknown>) =>
    text(object(field['fieldMeta'])['label'])

  /** Prefills are editable until the document's field metadata locks them. */
  const filledFields = (
    document: Record<string, unknown>,
    filled: ReadonlyMap<string, { value: string; wrap: boolean }>,
  ): Record<string, unknown>[] =>
    list(document['fields']).flatMap(field => {
      const meta = object(field['fieldMeta'])
      const fill = filled.get(labelOf(field))
      if (field['type'] !== 'TEXT' || !fill || meta['text'] !== fill.value)
        return []
      return [
        {
          ...field,
          fieldMeta: {
            ...meta,
            type: 'text',
            readOnly: true,
            required: false,
            ...(fill.wrap && { overflow: 'vertical' }),
          },
        },
      ]
    })

  /**
   * A signer sees another's fields only once the other has signed, so each gets a copy of every
   * value filled in, in the same place.
   */
  const copiesFor = (
    document: Record<string, unknown>,
    fields: Record<string, unknown>[],
  ) =>
    list(document['recipients'])
      .filter(({ role }) => role === 'SIGNER')
      .flatMap(({ id: recipientId }) => {
        const own = new Set(
          fields.filter(f => f['recipientId'] === recipientId).map(labelOf),
        )
        return fields
          .filter(field => !own.has(labelOf(field)))
          .map(field => ({
            recipientId,
            envelopeItemId: field['envelopeItemId'],
            type: 'TEXT',
            page: field['page'],
            positionX: Number(field['positionX']),
            positionY: Number(field['positionY']),
            width: Number(field['width']),
            height: Number(field['height']),
            fieldMeta: field['fieldMeta'],
          }))
      })

  const templatesIn = async (folderId?: string) => {
    const folder = folderId ? `&folderId=${encodeURIComponent(folderId)}` : ''
    const found: { id: string; name: string }[] = []
    for (let page = 1; page <= MAX_PAGES; page++) {
      const answer = object(
        await api.json(
          'GET',
          `/api/v2/envelope?type=TEMPLATE&page=${page}&perPage=${PAGE}${folder}`,
        ),
      )
      if (!Array.isArray(answer['data'])) throw api.unexpected()
      const templates = list(answer['data'])
      found.push(
        ...templates.map(t => ({
          id: text(t['id']),
          name: text(t['title']),
        })),
      )
      if (templates.length < PAGE) break
    }
    return found
  }

  const preferredTemplates = async () => {
    for (let page = 1; page <= MAX_PAGES; page++) {
      const folders = object(
        await api.json(
          'GET',
          `/api/v2/folder?type=TEMPLATE&page=${page}&perPage=${PAGE}`,
        ),
      )
      const { data, totalPages } = folders
      if (!Array.isArray(data) || typeof totalPages !== 'number')
        throw api.unexpected()
      for (const { id, name } of list(data)) {
        if (name !== TEMPLATE_FOLDER) continue
        if (typeof id !== 'string' || !id) throw api.unexpected()
        const templates = await templatesIn(id)
        if (templates.length) return templates
      }
      if (page >= totalPages) return []
    }
    throw new SigningError(
      `Too many Documenso folders to find ${TEMPLATE_FOLDER}`,
    )
  }

  return {
    status,
    template,

    async templates() {
      // Without a folder, Documenso lists only the templates in none.
      return templatesOr(await preferredTemplates(), () => templatesIn())
    },

    async send({ template, reference, signers, values, wrapFields }) {
      const form = new FormData()
      form.append(
        'payload',
        JSON.stringify({
          envelopeId: template.id,
          externalId: reference,
          recipients: signers.map(({ id, name, email }) => ({
            id: Number(id),
            name,
            email,
          })),
          prefillFields: Object.entries(values).map(([id, value]) => ({
            id: Number(id),
            type: 'text',
            value,
          })),
          distributeDocument: false,
        }),
      )
      const created = object(
        await api.json('POST', '/api/v2/envelope/use', form),
      )
      const id = text(created['id'])
      if (!id) throw api.unexpected()
      const filled = new Map(
        template.fields.flatMap(({ id, name }) => {
          const value = values[id]
          if (value === undefined) return []
          const wrap = !!wrapFields?.includes(id) || value.includes('\n')
          return [[name, { value, wrap }] as const]
        }),
      )
      if (filled.size) {
        const document = await envelope(id)
        const fields = filledFields(document, filled)
        if (fields.length !== Object.keys(values).length)
          throw new SigningError(
            'Documenso did not fill all the template fields. Check the template and try again.',
          )
        await api.json('POST', '/api/v2/envelope/field/update-many', {
          envelopeId: id,
          data: fields.map(({ id, type, fieldMeta }) => ({
            id,
            type,
            fieldMeta,
          })),
        })
        const copies = copiesFor(document, fields)
        if (copies.length)
          await api.json('POST', '/api/v2/envelope/field/create-many', {
            envelopeId: id,
            data: copies,
          })
      }
      const sent = object(
        await api.json('POST', '/api/v2/envelope/distribute', {
          envelopeId: id,
          meta: { distributionMethod: 'NONE' },
        }),
      )
      const links = Object.fromEntries(
        signers.flatMap(({ id: signer, email }) => {
          const recipient = list(sent['recipients']).find(
            r => text(r['email']).toLowerCase() === email.toLowerCase(),
          )
          const link = text(recipient?.['signingUrl'])
          return link ? [[signer, link]] : []
        }),
      )
      if (Object.keys(links).length !== signers.length) throw api.unexpected()
      return { id, links }
    },

    async signed(documentId) {
      const items = list((await envelope(documentId))['envelopeItems'])
      if (!items.length) throw api.unexpected()
      const files: { name: string; bytes: Buffer }[] = []
      for (const item of items) {
        files.push({
          name: text(item['title']) || 'Agreement',
          bytes: await api.pdf(
            `/api/v2/envelope/item/${encodeURIComponent(text(item['id']))}/download?version=signed`,
          ),
        })
      }
      return files
    },

    async cancel(documentId) {
      const before = await status(documentId)
      if (before.state !== 'pending') return before
      try {
        await api.json('POST', '/api/v2/envelope/cancel', {
          envelopeId: documentId,
        })
      } catch (error) {
        // It may have been signed since.
        const now = await status(documentId)
        if (now.state === 'pending') throw error
        return now
      }
      return { state: 'declined' }
    },
  }
}
