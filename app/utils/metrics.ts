/**
 * Minimal in-process Prometheus registry.
 *
 * This is deliberately dependency-free and process-local: the deployment is one
 * process (ADR-004), so a scrape reflects all traffic. Labels are bounded —
 * method + status, never the raw path — to keep cardinality predictable. When
 * the app gains replicas, each scrape is per-process and should be aggregated
 * by the monitoring system (or replaced with an OTel exporter).
 */

/** Duration buckets in milliseconds; exported as seconds in the text format. */
const DURATION_BUCKETS_MS = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10_000]

type RequestSeries = { method: string; status: number; count: number }

let series = new Map<string, RequestSeries>()
let bucketCounts = DURATION_BUCKETS_MS.map(() => 0)
let durationSumMs = 0
let durationCount = 0
let inFlight = 0
let sseActive = 0
let sseRejected = 0
let pendingRequestsSource: (() => number) | undefined

/**
 * Wire the server entrypoint's own in-flight counter into the registry. The
 * Node `serve()` and Bun `Bun.serve()` handles both expose `pendingRequests`;
 * read it lazily at scrape time so the gauge reflects the current value.
 */
export function setPendingRequestsSource(source: (() => number) | undefined): void {
  pendingRequestsSource = source
}

/** Increment the in-flight gauge when a request enters the logger. */
export function recordRequestStart(): void {
  inFlight++
}

/**
 * Record one completed request. `status` is the response status, 499 when the
 * client closed the connection before a response, or 500 when the handler threw
 * before producing one.
 */
export function recordHttpRequest(method: string, status: number, durationMs: number): void {
  inFlight = Math.max(0, inFlight - 1)

  let safeMethod = method.length > 0 ? method : 'UNKNOWN'
  let key = `${safeMethod}|${status}`
  let entry = series.get(key)
  if (entry == null) {
    entry = { method: safeMethod, status, count: 0 }
    series.set(key, entry)
  }
  entry.count++

  let duration = Number.isFinite(durationMs) ? Math.max(0, durationMs) : 0
  durationSumMs += duration
  durationCount++
  for (let i = 0; i < DURATION_BUCKETS_MS.length; i++) {
    if (duration <= DURATION_BUCKETS_MS[i]!) bucketCounts[i]!++
  }
}

/** Track a live SSE subscriber: `+1` on open, `-1` on close or drop. */
export function recordSseConnection(delta: 1 | -1): void {
  sseActive = Math.max(0, sseActive + delta)
}

/** Count a subscription refused by a channel's connection cap. */
export function recordSseRejection(): void {
  sseRejected++
}

/** Escape a Prometheus label value (quote, backslash, newline). */
function labelValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')
}

/** Render the current registry in Prometheus text exposition format. */
export function renderMetrics(): string {
  let lines: string[] = []

  lines.push('# HELP http_requests_total Completed HTTP requests by method and status.')
  lines.push('# TYPE http_requests_total counter')
  let entries = [...series.values()].toSorted(
    (a, b) => a.method.localeCompare(b.method) || a.status - b.status,
  )
  for (let entry of entries) {
    lines.push(
      `http_requests_total{method="${labelValue(entry.method)}",status="${entry.status}"} ${entry.count}`,
    )
  }

  lines.push(
    '# HELP http_request_duration_seconds Request duration from middleware entry to response headers.',
  )
  lines.push('# TYPE http_request_duration_seconds histogram')
  for (let i = 0; i < DURATION_BUCKETS_MS.length; i++) {
    let le = (DURATION_BUCKETS_MS[i]! / 1000).toString()
    lines.push(`http_request_duration_seconds_bucket{le="${le}"} ${bucketCounts[i]!}`)
  }
  lines.push(`http_request_duration_seconds_bucket{le="+Inf"} ${durationCount}`)
  lines.push(`http_request_duration_seconds_sum ${durationSumMs / 1000}`)
  lines.push(`http_request_duration_seconds_count ${durationCount}`)

  lines.push('# HELP http_requests_in_flight Requests currently being handled.')
  lines.push('# TYPE http_requests_in_flight gauge')
  lines.push(`http_requests_in_flight ${inFlight}`)

  let pendingRequests = 0
  if (pendingRequestsSource) {
    try {
      let value = pendingRequestsSource()
      pendingRequests = Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0
    } catch {
      pendingRequests = 0
    }
  }
  lines.push(
    '# HELP http_server_pending_requests In-flight HTTP requests tracked by the server entrypoint.',
  )
  lines.push('# TYPE http_server_pending_requests gauge')
  lines.push(`http_server_pending_requests ${pendingRequests}`)

  lines.push('# HELP sse_connections_active Live SSE subscribers in this process.')
  lines.push('# TYPE sse_connections_active gauge')
  lines.push(`sse_connections_active ${sseActive}`)

  lines.push('# HELP sse_connections_rejected_total SSE subscriptions refused by a cap.')
  lines.push('# TYPE sse_connections_rejected_total counter')
  lines.push(`sse_connections_rejected_total ${sseRejected}`)

  return lines.join('\n') + '\n'
}

/** Clear the registry. Only for tests that assert exact counters. */
export function resetMetrics(): void {
  series = new Map()
  bucketCounts = DURATION_BUCKETS_MS.map(() => 0)
  durationSumMs = 0
  durationCount = 0
  inFlight = 0
  sseActive = 0
  sseRejected = 0
  pendingRequestsSource = undefined
}
