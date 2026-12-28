import {
  client,
  list,
  object,
  SigningError,
  templatesOr,
  text,
  TEMPLATE_FOLDER,
  type DocumentStatus,
  type SigningService,
} from './service.ts'

const PAGE = 100
const MAX_PAGES = 20

/** DocuSeal's API, whose documents are submissions and whose signers are submitters. */
export function docuseal(address: string, apiKey: string): SigningService {
  const api = client('DocuSeal', address, { 'x-auth-token': apiKey })
  const unverified = () =>
    new SigningError(
      'StartEquity can’t verify this DocuSeal record. Check it in DocuSeal.',
    )

  // DocuSeal reuses numeric IDs across installations.
  const idWithSlug = (id: unknown, slug: unknown) => {
    const number = text(id)
    if (!number || typeof slug !== 'string' || !slug) throw api.unexpected()
    return `${number}:${slug}`
  }
  const splitId = (id: string) => {
    const [number, slug, extra] = id.split(':')
    if (!number || !slug || extra !== undefined) throw unverified()
    return { number, slug }
  }

  const submission = async (id: string) => {
    const { number, slug } = splitId(id)
    const found = object(
      await api.json('GET', `/api/submissions/${encodeURIComponent(number)}`),
    )
    if (!list(found['submitters']).some(signer => signer['slug'] === slug))
      throw unverified()
    return found
  }

  const template = async (id: string) => {
    const { number, slug } = splitId(id)
    const found = object(
      await api.json('GET', `/api/templates/${encodeURIComponent(number)}`),
    )
    if (!Array.isArray(found['fields'])) throw api.unexpected()
    if (found['slug'] !== slug) throw unverified()
    const fields = list(found['fields'])
    const unconditionalDocuments = new Set(
      list(found['schema'])
        .filter(item => !list(item['conditions']).length)
        .map(item => item['attachment_uuid']),
    )
    const signingRoles = new Set(
      fields
        .filter(
          field =>
            field['type'] === 'signature' &&
            field['required'] === true &&
            field['readonly'] !== true &&
            !list(field['conditions']).length &&
            list(field['areas']).some(area =>
              unconditionalDocuments.has(area['attachment_uuid']),
            ),
        )
        .map(field => field['submitter_uuid']),
    )
    const signers = list(found['submitters']).map(submitter => ({
      id: text(submitter['uuid']),
      name: text(submitter['name']),
      email: text(submitter['email']) || null,
      ...(!signingRoles.has(submitter['uuid']) && {
        requiresSignature: false as const,
      }),
    }))
    const signerIds = new Set(signers.map(({ id }) => id))
    if (signerIds.has('')) throw api.unexpected()
    return {
      id,
      name: text(found['name']),
      fields: fields.flatMap(field => {
        const signerId = text(field['submitter_uuid'])
        const name = text(field['name'])
        return field['type'] === 'text' && name && signerIds.has(signerId)
          ? [{ id: name, name, crops: false, signerId }]
          : []
      }),
      signers,
    }
  }

  const status = async (documentId: string): Promise<DocumentStatus> => {
    const found = await submission(documentId)
    if (found['status'] === 'completed')
      return { state: 'signed', on: text(found['completed_at']).slice(0, 10) }
    // An archived submission can't be signed, though its status stays pending.
    if (found['archived_at']) return { state: 'declined' }
    switch (found['status']) {
      case 'declined':
      case 'expired':
        return { state: 'declined' }
      case 'pending':
        return {
          state: 'pending',
          signed: list(found['submitters']).filter(
            signer => signer['status'] === 'completed',
          ).length,
        }
      default:
        throw api.unexpected()
    }
  }

  const templatesIn = async (folder: string) => {
    const found: { id: string; name: string }[] = []
    let after = ''
    for (let page = 1; page <= MAX_PAGES; page++) {
      const answer = object(
        await api.json('GET', `/api/templates?limit=${PAGE}${folder}${after}`),
      )
      if (!Array.isArray(answer['data'])) throw api.unexpected()
      const templates = list(answer['data'])
      found.push(
        ...templates.map(t => ({
          id: idWithSlug(t['id'], t['slug']),
          name: text(t['name']),
        })),
      )
      const next = text(object(answer['pagination'])['next'])
      if (templates.length < PAGE || !next) break
      after = `&after=${encodeURIComponent(next)}`
    }
    return found
  }

  return {
    status,
    template,

    async templates() {
      return templatesOr(await templatesIn(`&folder=${TEMPLATE_FOLDER}`), () =>
        templatesIn(''),
      )
    },

    async send({ template, reference, signers, values }) {
      // DocuSeal refuses a value sent with a signer whose fields don't include it.
      const fieldsOf = (signerId: string) =>
        template.fields.flatMap(field =>
          field.signerId === signerId && Object.hasOwn(values, field.id)
            ? [
                {
                  name: field.name,
                  default_value: values[field.id],
                  readonly: true,
                },
              ]
            : [],
        )
      const answer = await api.json('POST', '/api/submissions', {
        template_id: Number(splitId(template.id).number),
        send_email: false,
        // DocuSeal validates each UUID against the template used at creation.
        submitters: signers.map(({ id, name, email }) => ({
          uuid: id,
          name,
          email,
          external_id: reference,
          fields: fieldsOf(id),
        })),
      })
      const submitters = list(answer)
      const first = submitters[0] ?? {}
      const id = idWithSlug(first['submission_id'], first['slug'])
      const links = Object.fromEntries(
        submitters.flatMap(submitter => {
          const link = text(submitter['embed_src'])
          return link ? [[text(submitter['uuid']), link]] : []
        }),
      )
      if (signers.some(signer => !links[signer.id])) throw api.unexpected()
      return { id, links }
    },

    async signed(documentId) {
      const documents = list((await submission(documentId))['documents'])
      if (!documents.length) throw api.unexpected()
      const files: { name: string; bytes: Buffer }[] = []
      for (const document of documents) {
        // The link names the address DocuSeal gives signers, which this server may not reach.
        const url = URL.parse(text(document['url']))
        if (!url) throw api.unexpected()
        files.push({
          name: text(document['name']) || 'Agreement',
          bytes: await api.pdf(`${url.pathname}${url.search}`),
        })
      }
      return files
    },

    async cancel(documentId) {
      const before = await status(documentId)
      if (before.state !== 'pending') return before
      // DocuSeal does not accept a slug precondition on DELETE.
      await api.json(
        'DELETE',
        `/api/submissions/${encodeURIComponent(splitId(documentId).number)}`,
      )
      return status(documentId)
    },
  }
}
