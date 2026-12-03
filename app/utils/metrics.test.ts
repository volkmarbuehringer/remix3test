import * as assert from 'remix/assert'
import { beforeEach, describe, it } from 'remix/test'

import {
  recordHttpRequest,
  recordRequestStart,
  recordSseConnection,
  recordSseRejection,
  renderMetrics,
  resetMetrics,
  setPendingRequestsSource,
} from './metrics.ts'

describe('metrics registry', () => {
  beforeEach(() => {
    resetMetrics()
  })

  it('renders counters, a histogram and the in-flight gauge', () => {
    recordRequestStart()
    recordRequestStart()
    recordRequestStart()
    recordRequestStart()
    recordHttpRequest('GET', 200, 12)
    recordHttpRequest('GET', 200, 300)
    recordHttpRequest('POST', 404, 7)

    let text = renderMetrics()

    assert.match(text, /# TYPE http_requests_total counter/)
    assert.match(text, /http_requests_total\{method="GET",status="200"\} 2/)
    assert.match(text, /http_requests_total\{method="POST",status="404"\} 1/)
    assert.match(text, /http_request_duration_seconds_bucket\{le="0.01"\} 1/)
    assert.match(text, /http_request_duration_seconds_bucket\{le="0.5"\} 3/)
    assert.match(text, /http_request_duration_seconds_bucket\{le="\+Inf"\} 3/)
    assert.match(text, /http_request_duration_seconds_count 3/)
    assert.match(text, /http_requests_in_flight 1/)
  })

  it('reads the server pending-requests gauge lazily', () => {
    setPendingRequestsSource(() => 3)
    assert.match(renderMetrics(), /# TYPE http_server_pending_requests gauge/)
    assert.match(renderMetrics(), /http_server_pending_requests 3/)

    setPendingRequestsSource(() => Number.NaN)
    assert.match(renderMetrics(), /http_server_pending_requests 0/)

    setPendingRequestsSource(() => {
      throw new Error('server already stopped')
    })
    assert.match(renderMetrics(), /http_server_pending_requests 0/)
  })

  it('tracks live SSE connections and cap rejections', () => {
    recordSseConnection(1)
    recordSseConnection(1)
    recordSseConnection(-1)
    recordSseRejection()

    let text = renderMetrics()
    assert.match(text, /# TYPE sse_connections_active gauge/)
    assert.match(text, /sse_connections_active 1/)
    assert.match(text, /sse_connections_rejected_total 1/)

    recordSseConnection(-1)
    recordSseConnection(-1)
    assert.match(renderMetrics(), /sse_connections_active 0/, 'the gauge never goes negative')
  })

  it('escapes label values and clamps the in-flight gauge', () => {
    recordHttpRequest('GET"\nX', 200, 1)
    recordHttpRequest('GET', 200, Number.NaN)

    let text = renderMetrics()
    assert.ok(text.includes('method="GET\\"\\nX"'), 'quotes and newlines are escaped')
    assert.match(text, /http_request_duration_seconds_count 2/)
    assert.match(text, /http_requests_in_flight 0/)
  })
})
