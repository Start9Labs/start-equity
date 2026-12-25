import {
  client,
  list,
  object,
  text,
  SigningError,
  type DocumentStatus,
  type SigningService,
} from './service.ts'

const PAGE = 100
const MAX_PAGES = 20

/** DocuSeal's API, whose documents are submissions and whose signers are submitters. */
export function docuseal(address: string, apiKey: string): SigningService {
  const api = client('DocuSeal', address, { 'x-auth-token': apiKey })
  // DocuSeal counts from 1 in every installation; the random slug tells this one's records apart.
  const idWithSlug = (record: Record<string, unknown>, id: string) =>
    `${id}:${text(record['slug'])}`
  const split = (id: string) => {
    const [number = '', slug = ''] = id.split(':')
    return { number, slug }
  }
  const replaced = () =>
    new SigningError(
      'DocuSeal no longer has this. If its data was replaced, start over or disconnect on the Agreements page.',
    )

  const submission = async (id: string) => {
    const { number, slug } = split(id)
    const found = object(
      await api.json('GET', `/api/submissions/${encodeURIComponent(number)}`),
    )
    if (
      !slug ||
      !list(found['submitters']).some(signer => text(signer['slug']) === slug)
    )
      throw replaced()
    return found
  }

  const template = async (id: string) => {
    const { number, slug } = split(id)
    const found = object(
      await api.json('GET', `/api/templates/${encodeURIComponent(number)}`),
    )
    if (!Array.isArray(found['fields'])) throw api.unexpected()
    if (!slug || text(found['slug']) !== slug) throw replaced()
    const submitters = list(found['submitters'])
    const roles = new Map(
      submitters.map(submitter => [
        text(submitter['uuid']),
        text(submitter['name']),
      ]),
    )
    return {
      id,
      name: text(found['name']),
      fields: list(found['fields']).flatMap(field => {
        const signerId = roles.get(text(field['submitter_uuid']))
        const name = text(field['name'])
        return field['type'] === 'text' && name && signerId
          ? [{ id: name, name, crops: false, signerId }]
          : []
      }),
      signers: submitters.map(submitter => ({
        id: text(submitter['name']),
        name: text(submitter['name']),
        email: text(submitter['email']) || null,
      })),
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
        return { state: 'pending' }
      default:
        throw api.unexpected()
    }
  }

  return {
    status,
    template,

    async templates() {
      const found: { id: string; name: string }[] = []
      let after = ''
      for (let page = 1; page <= MAX_PAGES; page++) {
        const answer = object(
          await api.json('GET', `/api/templates?limit=${PAGE}${after}`),
        )
        if (!Array.isArray(answer['data'])) throw api.unexpected()
        const templates = list(answer['data'])
        found.push(
          ...templates.map(t => ({
            id: idWithSlug(t, text(t['id'])),
            name: text(t['name']),
          })),
        )
        const next = text(object(answer['pagination'])['next'])
        if (templates.length < PAGE || !next) break
        after = `&after=${encodeURIComponent(next)}`
      }
      return found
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
        template_id: Number(split(template.id).number),
        send_email: false,
        submitters: signers.map(({ id, name, email }) => ({
          role: id,
          name,
          email,
          external_id: reference,
          fields: fieldsOf(id),
        })),
      })
      const submitters = list(answer)
      const first = submitters[0] ?? {}
      const id = text(first['submission_id'])
      const links = Object.fromEntries(
        submitters.flatMap(submitter => {
          const link = text(submitter['embed_src'])
          return link ? [[text(submitter['role']), link]] : []
        }),
      )
      if (
        !id ||
        !text(first['slug']) ||
        signers.some(signer => !links[signer.id])
      )
        throw api.unexpected()
      return { id: idWithSlug(first, id), links }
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
      await api.json(
        'DELETE',
        `/api/submissions/${encodeURIComponent(split(documentId).number)}`,
      )
      return status(documentId)
    },
  }
}
