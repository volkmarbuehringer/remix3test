import { describe, it } from 'remix/test'
import * as assert from 'remix/assert'

import { jsonBody } from './json-body.ts'

describe('jsonBody', () => {
  it('propagates a body-read abort instead of reporting invalid JSON', async () => {
    let reason = new DOMException('client disconnected', 'AbortError')
    let request = new Request('https://remix.run/api/test', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': '2',
      },
      signal: AbortSignal.abort(reason),
    })
    Object.defineProperty(request, 'text', {
      value: () => Promise.reject(reason),
    })
    let context = { request } as never

    let error: unknown
    try {
      await jsonBody({ maxSize: 1024 })(context, async () => new Response('ok'))
    } catch (caught) {
      error = caught
    }

    assert.equal(error, reason, 'the abort reason must reach the router unchanged')
  })
})
