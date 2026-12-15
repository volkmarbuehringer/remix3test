import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'
import { createRouter } from 'remix/router'

import { apiJsonErrors } from './api-errors.ts'
import { requestId } from './request-id.ts'
import { requestTimeout } from './request-timeout.ts'

const BASE = 'https://remix.run'

function createTestRouter() {
  let router = createRouter({ middleware: [requestId(), apiJsonErrors()] })
  router.get('/api/boom', () => {
    throw new Error('simulated API failure')
  })
  router.get('/page/boom', () => {
    throw new Error('simulated page failure')
  })
  return router
}

describe('apiJsonErrors middleware', () => {
  it('answers an uncaught API error with JSON, a request id, and no-store', async () => {
    let response = await createTestRouter().fetch(`${BASE}/api/boom`, {
      headers: { 'X-Request-Id': 'api-error-test-1' },
    })

    assert.equal(response.status, 500)
    assert.match(response.headers.get('Content-Type') ?? '', /application\/json/)
    assert.equal(response.headers.get('Cache-Control'), 'no-store')
    assert.equal(response.headers.get('X-Request-Id'), 'api-error-test-1')

    let body = await response.json()
    assert.equal(body.error, 'Internal Server Error')
    assert.equal(body.code, 'internal_error')
    assert.equal(body.requestId, 'api-error-test-1')
  })

  it('keeps the request id after requestTimeout replaces context.request', async () => {
    let router = createRouter({
      middleware: [requestId(), requestTimeout({ timeoutMs: 60_000 }), apiJsonErrors()],
    })
    router.get('/api/boom', () => {
      throw new Error('simulated API failure')
    })

    let response = await router.fetch(`${BASE}/api/boom`, {
      headers: { 'X-Request-Id': 'timeout-api-error-1' },
    })

    assert.equal(response.status, 500)
    assert.equal(response.headers.get('X-Request-Id'), 'timeout-api-error-1')
    let body = await response.json()
    assert.equal(body.requestId, 'timeout-api-error-1')
  })

  it('leaves non-API errors for the server error boundary', async () => {
    await assert.rejects(createTestRouter().fetch(`${BASE}/page/boom`), /simulated page failure/)
  })
})
