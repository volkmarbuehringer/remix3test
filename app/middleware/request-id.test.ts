import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'
import type { RequestContext } from 'remix/router'

import { router } from '../test-router.ts'
import { RequestId, requestId } from './request-id.ts'

const BASE = 'https://remix.run'

describe('request id middleware', () => {
  it('generates an id and returns it in the response header', async () => {
    let response = await router.fetch(`${BASE}/metrics`)

    let id = response.headers.get('X-Request-Id')
    assert.ok(id, 'every response carries X-Request-Id')
    assert.match(id!, /^[0-9a-f-]{36}$/)
  })

  it('echoes a well-formed incoming id', async () => {
    let response = await router.fetch(`${BASE}/metrics`, {
      headers: { 'X-Request-Id': 'proxy-trace-1234' },
    })

    assert.equal(response.headers.get('X-Request-Id'), 'proxy-trace-1234')
  })

  it('replaces an invalid incoming id instead of trusting it', async () => {
    let response = await router.fetch(`${BASE}/metrics`, {
      headers: { 'X-Request-Id': 'short' },
    })

    let id = response.headers.get('X-Request-Id')
    assert.notEqual(id, 'short')
    assert.match(id!, /^[0-9a-f-]{36}$/)
  })

  it('does not leak one request id into another', async () => {
    let [a, b] = await Promise.all([
      router.fetch(`${BASE}/metrics`),
      router.fetch(`${BASE}/metrics`),
    ])

    assert.notEqual(a.headers.get('X-Request-Id'), b.headers.get('X-Request-Id'))
  })

  it('stores the id on the request context for downstream readers', async () => {
    let request = new Request(`${BASE}/anything`)
    let values = new Map<object, unknown>()
    let context = {
      request,
      url: new URL(request.url),
      set(key: object, value: unknown) {
        values.set(key, value)
      },
    } as unknown as RequestContext

    await requestId()(context, async () => new Response('ok'))

    assert.match(String(values.get(RequestId)), /^[0-9a-f-]{36}$/)
  })
})
