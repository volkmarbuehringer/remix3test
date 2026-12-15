import { describe, it } from 'remix/test'
import * as assert from 'remix/assert'
import { createRouter, type RequestContext } from 'remix/router'
import { csp } from 'remix/middleware/csp'
import { FastResponse } from 'remix/node-fetch-server'

import { globalRateLimit } from './global-rate-limit.ts'
import { fastResponse } from '../utils/fast-response.ts'
import { contentSecurityPolicy } from './security-headers.ts'

// `globalRateLimit()` defaults to `skip: isTest`, so the wired router never
// exercises it. These cases call the middleware with `skip: false`, which is
// also the only way to reach the 429 page — the one response in the chain that
// used to render an inline <style> the app's own CSP blocks.

const BASE = 'http://localhost'

function createContext(path = '/', headers: Record<string, string> = {}): RequestContext {
  let url = `${BASE}${path}`
  return {
    request: new Request(url, { headers }),
    url: new URL(url),
    // The limiter only logs through this; no context key is registered here.
    get: () => undefined,
  } as unknown as RequestContext
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function ok(): Promise<Response> {
  return Promise.resolve(new Response('ok'))
}

describe('globalRateLimit middleware', () => {
  it('passes requests through and reports the remaining budget', async () => {
    let limiter = globalRateLimit({ maxPerWindow: 2, windowMs: 60_000, skip: false })

    let first = await limiter(createContext(), ok)
    assert.equal(first.status, 200)
    assert.equal(await first.text(), 'ok')
    assert.equal(first.headers.get('Ratelimit-Limit'), '2')
    assert.equal(first.headers.get('Ratelimit-Remaining'), '1')
    assert.equal(first.headers.get('Retry-After'), null)
  })

  it('answers 429 with Retry-After and the quota headers once the window is full', async () => {
    let limiter = globalRateLimit({ maxPerWindow: 1, windowMs: 60_000, skip: false })

    assert.equal((await limiter(createContext(), ok)).status, 200)

    let blocked = await limiter(createContext(), ok)
    assert.equal(blocked.status, 429)
    assert.equal(blocked.statusText, 'Too Many Requests')
    assert.equal(blocked.headers.get('Content-Type'), 'text/html; charset=utf-8')
    assert.equal(blocked.headers.get('Cache-Control'), 'no-store')
    assert.equal(blocked.headers.get('Ratelimit-Limit'), '1')
    assert.equal(blocked.headers.get('Ratelimit-Remaining'), '0')

    let retryAfter = Number(blocked.headers.get('Retry-After'))
    assert.ok(retryAfter > 0 && retryAfter <= 60, `Retry-After must be a positive window remainder`)
    assert.equal(blocked.headers.get('Ratelimit-Reset'), String(retryAfter))

    let body = await blocked.text()
    assert.ok(body.includes('Zu viele Anfragen'), 'the page keeps the German copy')
    assert.ok(body.includes(`in ${retryAfter} Sekunden`), 'the page shows the wait')
    assert.ok(!body.includes('<script'), 'the page stays script-less')
  })

  it('renders the throttle page with the request nonce the CSP requires', async () => {
    // Exercises the real pairing: `csp()` mints the nonce into the request
    // context, and the 429 page must echo it or `style-src-elem` drops the
    // stylesheet and the user sees the unstyled fallback.
    let router = createRouter({
      middleware: [
        csp({ policy: contentSecurityPolicy, filter: () => true }),
        globalRateLimit({ maxPerWindow: 1, windowMs: 60_000, skip: false }),
      ],
    })
    router.get('/', () => new Response('ok'))

    let allowed = await router.fetch(`${BASE}/`, { headers: { 'X-Client-Ip': '203.0.113.7' } })
    assert.equal(allowed.status, 200)

    let blocked = await router.fetch(`${BASE}/`, { headers: { 'X-Client-Ip': '203.0.113.7' } })
    assert.equal(blocked.status, 429)

    let policy = blocked.headers.get('Content-Security-Policy')
    assert.ok(policy, 'the 429 must carry the app policy')
    assert.ok(!policy.includes("'unsafe-inline'"), 'the policy must not allow inline styles')

    let nonce = /'nonce-([^']+)'/.exec(policy)?.[1]
    assert.ok(nonce, 'csp() should mint a nonce')

    let body = await blocked.text()
    assert.ok(
      body.includes(`<style nonce="${nonce}">`),
      'the inline <style> must carry the request nonce',
    )
  })

  it('keeps a FastResponse direct-write wrapper and stamps its headers in place', async () => {
    let limiter = globalRateLimit({ maxPerWindow: 2, windowMs: 60_000, skip: false })

    let response = await limiter(createContext('/metrics'), () =>
      Promise.resolve(fastResponse('metrics', { headers: { 'Content-Type': 'text/plain' } })),
    )

    assert.ok(response instanceof FastResponse, 'the direct-write wrapper must not materialize')
    assert.equal(response.headers.get('Ratelimit-Limit'), '2')
    assert.equal(response.headers.get('Ratelimit-Remaining'), '1')
    assert.equal(await response.text(), 'metrics')
  })

  it('does not throttle or count /assets/ requests', async () => {
    let limiter = globalRateLimit({ maxPerWindow: 1, windowMs: 60_000, skip: false })

    for (let i = 0; i < 5; i++) {
      let response = await limiter(createContext('/assets/app.js'), ok)
      assert.equal(response.status, 200, 'assets bypass the limiter')
      assert.equal(response.headers.get('Ratelimit-Remaining'), null, 'and are not counted')
    }
  })

  it('stays inert when skipped', async () => {
    let limiter = globalRateLimit({ maxPerWindow: 1, windowMs: 60_000, skip: true })

    for (let i = 0; i < 3; i++) {
      let response = await limiter(createContext(), ok)
      assert.equal(response.status, 200)
      assert.equal(response.headers.get('Ratelimit-Limit'), null)
    }
  })

  it('keys the budget by the trusted socket IP', async () => {
    let limiter = globalRateLimit({ maxPerWindow: 1, windowMs: 60_000, skip: false })

    assert.equal(
      (await limiter(createContext('/', { 'X-Client-Ip': '203.0.113.1' }), ok)).status,
      200,
    )
    assert.equal(
      (await limiter(createContext('/', { 'X-Client-Ip': '203.0.113.2' }), ok)).status,
      200,
    )
    assert.equal(
      (await limiter(createContext('/', { 'X-Client-Ip': '203.0.113.1' }), ok)).status,
      429,
      'one client exhausting its budget must not block another',
    )
  })

  it('unblocks once the window has passed', async () => {
    let limiter = globalRateLimit({ maxPerWindow: 1, windowMs: 20, skip: false })

    assert.equal((await limiter(createContext(), ok)).status, 200)
    assert.equal((await limiter(createContext(), ok)).status, 429)

    await delay(40)
    assert.equal((await limiter(createContext(), ok)).status, 200)
  })
})
