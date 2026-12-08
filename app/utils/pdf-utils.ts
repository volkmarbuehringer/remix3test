import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import pdfmake from 'pdfmake'
import type { TDocumentDefinitions } from 'pdfmake/interfaces.js'
import { SuperHeaders } from 'remix/headers'

import { fastResponse } from './fast-response.ts'

let initialized = false

function ensureFonts() {
  if (initialized) return
  pdfmake.setUrlAccessPolicy(() => false)
  let dir = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../node_modules/pdfmake/fonts/Roboto',
  )
  pdfmake.setLocalAccessPolicy((fp: string) => fp.startsWith(dir))
  pdfmake.setFonts({
    Roboto: {
      normal: path.join(dir, 'Roboto-Regular.ttf'),
      bold: path.join(dir, 'Roboto-Medium.ttf'),
      italics: path.join(dir, 'Roboto-Italic.ttf'),
      bolditalics: path.join(dir, 'Roboto-MediumItalic.ttf'),
    },
  })
  initialized = true
}

export const PDF_TRUNCATED_NOTE = ' — Hinweis: Ergebnis auf 10.000 Einträge begrenzt.'

export async function generatePdfBuffer(docDef: TDocumentDefinitions): Promise<Buffer> {
  ensureFonts()
  let doc = pdfmake.createPdf({
    defaultStyle: { font: 'Roboto' },
    ...docDef,
  })
  return await doc.getBuffer()
}

/**
 * Wrap a PDF buffer as an attachment-download Response with the standard
 * headers (Content-Type, Content-Disposition, Content-Length, nosniff) used
 * by the PDF export routes. Returns a `FastResponse` so Node's `serve()` writes
 * the bytes directly; the Bun entry materializes it before `Bun.serve()` (see
 * `app/utils/bun-response.ts`).
 *
 * Exports are generated per request from session-scoped rows (owner filters,
 * admin views) and their URL carries no user identity, so a shared cache must
 * never store one. `securityHeaders()` only defaults a cache policy for HTML
 * and error responses, which makes this explicit `private, no-store` the
 * route's own responsibility (matching the uploads ZIP attachment).
 */
export function pdfAttachmentResponse(buffer: Buffer, filename: string): Response {
  let headers = new SuperHeaders()
  headers.contentType = 'application/pdf'
  headers.contentDisposition = { type: 'attachment', filename }
  headers.contentLength = buffer.length
  headers.set('X-Content-Type-Options', 'nosniff')
  headers.set('Cache-Control', 'private, no-store, no-transform')
  return fastResponse(new Uint8Array(buffer), { headers })
}
