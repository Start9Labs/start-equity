import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import type { TemplateFormat } from './templates.ts'

const run = promisify(execFile)
const TIMEOUT_MS = 60_000

/** Why a document can't become a PDF, in words for the admin. */
export class PdfError extends Error {}

export interface PdfConverter {
  convert(document: {
    format: TemplateFormat
    bytes: Uint8Array
  }): Promise<Buffer>
  /** The characters of the text no installed font can draw, which would print as boxes. */
  undrawable(text: string): Promise<string[]>
}

const missing = (error: unknown) =>
  (error as NodeJS.ErrnoException).code === 'ENOENT'

/** Converts one document at a time with the LibreOffice on the PATH. */
export function libreOffice(): PdfConverter {
  let queue: Promise<unknown> = Promise.resolve()

  const convert: PdfConverter['convert'] = async ({ format, bytes }) => {
    const dir = await mkdtemp(join(tmpdir(), 'start-equity-pdf-'))
    try {
      await writeFile(join(dir, `document.${format}`), bytes)
      await run(
        'soffice',
        [
          `-env:UserInstallation=${pathToFileURL(join(dir, 'profile')).href}`,
          '--headless',
          '--convert-to',
          'pdf:writer_pdf_Export',
          '--outdir',
          dir,
          join(dir, `document.${format}`),
        ],
        { timeout: TIMEOUT_MS, killSignal: 'SIGKILL', cwd: dir },
      )
      return await readFile(join(dir, 'document.pdf'))
    } catch (error) {
      if (missing(error) && (error as NodeJS.ErrnoException).syscall !== 'open')
        throw new PdfError('LibreOffice is not installed on this server')
      throw new PdfError('LibreOffice could not turn the document into a PDF')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }

  return {
    convert(document) {
      const result = queue.then(() => convert(document))
      queue = result.catch(() => {})
      return result
    },
    async undrawable(text) {
      const characters = [...new Set(text)].filter(c => c > '\u007e')
      const drawn = await Promise.all(
        characters.map(async character => {
          const code = character.codePointAt(0)!.toString(16)
          try {
            return !!(await run('fc-list', [`:charset=${code}`, 'family']))
              .stdout
          } catch (error) {
            if (missing(error))
              throw new PdfError('Fontconfig is not installed on this server')
            throw error
          }
        }),
      )
      return characters.filter((_, i) => !drawn[i])
    },
  }
}
