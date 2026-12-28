/** Why a signing service couldn't do something, in words for the admin. */
export class SigningError extends Error {}

export interface TemplateSummary {
  id: string
  name: string
}

export interface TemplateDetails extends TemplateSummary {
  /** The text fields StartEquity can give a value. */
  fields: {
    id: string
    name: string
    signerId: string
    /** The service would cut a long value off without saying so. */
    crops: boolean
  }[]
  /** Everyone who acts on the document. A signature is required unless marked otherwise. */
  signers: {
    id: string
    name: string
    email: string | null
    requiresSignature?: false
  }[]
}

export interface SendRequest {
  /** As the service gave it just now. */
  template: TemplateDetails
  /** Names the security in the service, for people looking there. */
  reference: string
  /** Everyone who signs, by the template's signer IDs. */
  signers: { id: string; name: string; email: string }[]
  /** Values by the template's field IDs; the signer can't change them. */
  values: Record<string, string>
  /** Fields that must wrap at their width even for one line of input. */
  wrapFields?: readonly string[]
}

export interface SentDocument {
  id: string
  /** Where each signer signs, by the template's signer IDs. */
  links: Record<string, string>
}

export type DocumentStatus =
  /** With how many signers have signed so far. */
  | { state: 'pending'; signed: number }
  /** A signer refused, or the service stopped the document. */
  | { state: 'declined' }
  /** Everyone has signed. */
  | { state: 'signed'; on: string }

/** The folder in the service whose templates are the only ones offered, once it holds any. */
export const TEMPLATE_FOLDER = 'StartEquity'

/** Uses the existing template list only when the preferred list is empty. */
export const templatesOr = (
  preferred: TemplateSummary[],
  fallback: () => Promise<TemplateSummary[]>,
) => (preferred.length ? preferred : fallback())

/** What StartEquity asks of a signing service, whichever it is. */
export interface SigningService {
  /** The templates in `TEMPLATE_FOLDER`, or the service's default list when missing or empty. */
  templates(): Promise<TemplateSummary[]>
  /** Reads existing template references regardless of the picker filter. */
  template(id: string): Promise<TemplateDetails>
  /** Creates the document without emailing anyone. */
  send(request: SendRequest): Promise<SentDocument>
  status(documentId: string): Promise<DocumentStatus>
  /** The signed PDFs, once everyone has signed. */
  signed(documentId: string): Promise<{ name: string; bytes: Buffer }[]>
  /** Stops a document nobody should sign any more, and says how it ended: signed, when that came first. */
  cancel(documentId: string): Promise<DocumentStatus>
}

const TIMEOUT_MS = 30_000
const MAX_PDF_BYTES = 50 * 1024 * 1024

/** Calls one service's API at its address, never following a redirect with the key. */
export function client(
  name: string,
  address: string,
  headers: Record<string, string>,
) {
  const base = address.replace(/\/+$/, '')

  const request = async (method: string, path: string, body?: unknown) => {
    if (!base)
      throw new SigningError(`StartEquity doesn't know where ${name} is`)
    let response: Response
    try {
      response = await fetch(`${base}${path}`, {
        method,
        headers:
          body === undefined || body instanceof FormData
            ? headers
            : { ...headers, 'content-type': 'application/json' },
        body:
          body === undefined || body instanceof FormData
            ? body
            : JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
    } catch {
      throw new SigningError(`${name} can't be reached at ${base}`)
    }
    if (response.ok) return response
    if (response.status === 401 || response.status === 403)
      throw new SigningError(`${name} refused the API key`)
    const text = await response.text().catch(() => '')
    let reason: unknown
    try {
      const { message, error } = JSON.parse(text)
      reason = message ?? error
    } catch {}
    throw new SigningError(
      `${name}: ${typeof reason === 'string' ? reason.slice(0, 200) : `error ${response.status}`}`,
    )
  }

  return {
    async json(method: string, path: string, body?: unknown): Promise<unknown> {
      const response = await request(method, path, body)
      try {
        return await response.json()
      } catch {
        throw new SigningError(
          `${base} doesn't answer like ${name}. Check the address.`,
        )
      }
    },
    async pdf(path: string): Promise<Buffer> {
      const response = await request('GET', path)
      const chunks: Uint8Array[] = []
      let size = 0
      for await (const chunk of response.body ?? []) {
        size += chunk.length
        if (size > MAX_PDF_BYTES)
          throw new SigningError(`${name}'s signed PDF is too large`)
        chunks.push(chunk)
      }
      const bytes = Buffer.concat(chunks)
      if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-')
        throw new SigningError(`${name} didn't return a PDF`)
      return bytes
    },
    unexpected: () =>
      new SigningError(`${name} answered in a way StartEquity doesn't know`),
  }
}

type Json = Record<string, unknown>
export const object = (value: unknown): Json =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Json)
    : {}
export const list = (value: unknown): Json[] =>
  Array.isArray(value) ? value.map(object) : []
/** An ID or name, however the service types it. */
export const text = (value: unknown): string =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : ''
