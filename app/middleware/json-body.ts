import { createContextKey, type Middleware } from 'remix/router'
import { ContentType } from 'remix/headers/content-type'

const JsonBody = createContextKey<unknown>()

/**
 * The exact raw text of a parsed JSON body. HMAC webhook signatures must be
 * verified over the received bytes, not a re-serialization of the parsed value
 * (key order/whitespace would differ), so jsonBody() captures the text it read.
 */
export const RawBody = createContextKey<string>()

async function readBodyWithLimit(request: Request, maxSize: number): Promise<string | null> {
  let reader = request.body?.getReader()
  if (!reader) return null
  let chunks: Uint8Array[] = []
  let total = 0
  while (true) {
    let { done, value } = await reader.read()
    if (done) break
    let data = value!
    total += data.length
    if (total > maxSize) {
      await reader.cancel()
      return null
    }
    chunks.push(data)
  }
  let merged = new Uint8Array(total)
  let offset = 0
  for (let chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.length
  }
  return new TextDecoder().decode(merged)
}

export function jsonBody(options?: {
  maxSize?: number
}): Middleware<
  [
    { key: typeof JsonBody; value: unknown; property: 'jsonBody' },
    { key: typeof RawBody; value: string; property: 'rawBody' },
  ]
> {
  return async (context, next) => {
    let contentType = context.request.headers.get('Content-Type')

    // Match the parsed media type, not a substring: `includes('application/json')`
    // also accepts `application/json-patch+json` and friends, whose bodies are not
    // plain JSON. `ContentType` ignores parameters (`;charset=utf-8`).
    if (contentType != null && ContentType.from(contentType).mediaType === 'application/json') {
      if (options?.maxSize) {
        let contentLength = Number(context.request.headers.get('Content-Length')) || 0
        let isChunked =
          context.request.headers.get('Transfer-Encoding')?.toLowerCase() === 'chunked'

        if (isChunked || !contentLength) {
          let text = await readBodyWithLimit(context.request, options.maxSize)
          if (text === null) {
            return Response.json({ error: 'Payload too large' }, { status: 413 })
          }
          try {
            let body = JSON.parse(text)
            context.set(JsonBody, body, { property: 'jsonBody' })
            context.set(RawBody, text, { property: 'rawBody' })
          } catch {
            return Response.json({ error: 'Invalid JSON body' }, { status: 400 })
          }
          return next()
        }

        if (contentLength > options.maxSize) {
          return Response.json({ error: 'Payload too large' }, { status: 413 })
        }
      }

      try {
        // Read as text (not request.json()) so the exact received bytes are kept
        // for HMAC webhook signature verification; parsing is identical.
        let text = await context.request.text()
        let body = JSON.parse(text)
        context.set(JsonBody, body, { property: 'jsonBody' })
        context.set(RawBody, text, { property: 'rawBody' })
      } catch (error) {
        // Reading the request body can reject when the caller disconnects (or
        // an enclosing deadline aborts); that is cancellation, not malformed
        // JSON (guide 14 §"Cancel server work with request.signal").
        if (context.request.signal.aborted) throw error
        return Response.json({ error: 'Invalid JSON body' }, { status: 400 })
      }
    }

    return next()
  }
}
