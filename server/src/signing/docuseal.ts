import {
  client,
  list,
  object,
  text,
  type DocumentStatus,
  type SigningService,
} from './service.ts'

const PAGE = 100
const MAX_PAGES = 20

/** DocuSeal's API, whose documents are submissions and whose signers are submitters. */
export function docuseal(address: string, apiKey: string): SigningService {
  const api = client('DocuSeal', address, { 'x-auth-token': apiKey })
  const submission = async (id: string) =>
    object(await api.json('GET', `/api/submissions/${encodeURIComponent(id)}`))

  const templateOf = async (id: string) => {
    const found = object(
      await api.json('GET', `/api/templates/${encodeURIComponent(id)}`),
    )
    if (!Array.isArray(found['fields'])) throw api.unexpected()
    return found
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
          ...templates.map(t => ({ id: text(t['id']), name: text(t['name']) })),
        )
        const next = text(object(answer['pagination'])['next'])
        if (templates.length < PAGE || !next) break
        after = `&after=${encodeURIComponent(next)}`
      }
      return found
    },

    async template(id) {
      const found = await templateOf(id)
      return {
        id,
        name: text(found['name']),
        // DocuSeal takes values by name, and shrinks one that is too long.
        fields: list(found['fields'])
          .filter(field => field['type'] === 'text' && text(field['name']))
          .map(field => ({
            id: text(field['name']),
            name: text(field['name']),
            crops: false,
          })),
        signers: list(found['submitters']).map(submitter => ({
          id: text(submitter['name']),
          name: text(submitter['name']),
          email: text(submitter['email']) || null,
        })),
      }
    },

    async send({ templateId, reference, signers, values }) {
      const template = await templateOf(templateId)
      const roles = new Map(
        list(template['submitters']).map(s => [
          text(s['uuid']),
          text(s['name']),
        ]),
      )
      // DocuSeal refuses a value sent with a signer whose fields don't include it.
      const fieldsOf = (role: string) =>
        list(template['fields'])
          .filter(field => roles.get(text(field['submitter_uuid'])) === role)
          .flatMap(field => {
            const name = text(field['name'])
            return Object.hasOwn(values, name)
              ? [{ name, default_value: values[name], readonly: true }]
              : []
          })
      const answer = await api.json('POST', '/api/submissions', {
        template_id: Number(templateId),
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
      const id = text(submitters[0]?.['submission_id'])
      const links = Object.fromEntries(
        submitters.flatMap(submitter => {
          const link = text(submitter['embed_src'])
          return link ? [[text(submitter['role']), link]] : []
        }),
      )
      if (!id || signers.some(signer => !links[signer.id]))
        throw api.unexpected()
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
      await api.json(
        'DELETE',
        `/api/submissions/${encodeURIComponent(documentId)}`,
      )
      return status(documentId)
    },
  }
}
