import * as assert from 'remix/assert'
import { FastResponse } from 'remix/node-fetch-server'
import { afterEach, describe, it } from 'remix/test'

import { router } from '../../test-router.ts'

const BASE = 'https://remix.run'
const METRICS_URL = `${BASE}/metrics`

describe('metrics endpoint', () => {
  let previousToken: string | undefined

  afterEach(() => {
    if (previousToken === undefined) delete process.env.METRICS_TOKEN
    else process.env.METRICS_TOKEN = previousToken
    previousToken = undefined
  })

  it('serves Prometheus text in test/development', async () => {
    let response = await router.fetch(METRICS_URL)

    assert.equal(response.status, 200)
    assert.ok(response instanceof FastResponse, 'metrics uses the direct-write path on Node')
    assert.equal(
      response.headers.get('Set-Cookie'),
      null,
      'a scrape must not mint a session cookie',
    )
    assert.ok(response.headers.get('Content-Security-Policy'), 'the direct-write path keeps CSP')
    assert.ok(response.headers.get('X-Request-Id'), 'the direct-write path keeps the request id')
    assert.match(response.headers.get('Content-Type') ?? '', /text\/plain/)
    let body = await response.text()
    assert.match(body, /# TYPE http_requests_total counter/)
    assert.match(body, /# TYPE http_request_duration_seconds histogram/)
    assert.match(body, /http_requests_in_flight \d+/)
    assert.match(body, /# TYPE http_server_pending_requests gauge/)
    assert.match(body, /http_server_pending_requests \d+/)
  })

  it('requires the configured bearer token', async () => {
    previousToken = process.env.METRICS_TOKEN
    process.env.METRICS_TOKEN = 'metrics-test-token'

    let missing = await router.fetch(METRICS_URL)
    assert.equal(missing.status, 404)

    let wrong = await router.fetch(METRICS_URL, {
      headers: { Authorization: 'Bearer nope' },
    })
    assert.equal(wrong.status, 404)

    let ok = await router.fetch(METRICS_URL, {
      headers: { Authorization: 'Bearer metrics-test-token' },
    })
    assert.equal(ok.status, 200)
  })
})
