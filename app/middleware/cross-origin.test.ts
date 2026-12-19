import { describe, it } from 'remix/test'
import * as assert from 'remix/assert'
import { createRouter } from 'remix/router'

import { crossOriginProtectionMiddleware } from './cross-origin.ts'
import { router as appRouter } from '../test-router.ts'
import { routes } from '../routes.ts'

const BASE = 'https://remix.run'
const MISSING_ORIGIN_FILE = '/nonexistent/public-origin-for-cop-test'

function createTestRouter() {
  let router = createRouter({ middleware: [crossOriginProtectionMiddleware()] })
  router.get('/protected', () => new Response('ok'))
  router.post('/protected', () => new Response('ok'))
  router.post('/webhook', () => new Response('bypassed'))
  router.post('/app-webhook', () => new Response('bypassed'))
  router.post('/callback', () => new Response('bypassed'))
  router.post('/csp-reports', () => new Response('bypassed'))
  router.post('/api/login', () => new Response('bypassed'))
  return router
}

async function withEnv(
  overrides: Record<string, string | undefined>,
  fn: () => Promise<void>,
): Promise<void> {
  let saved: Record<string, string | undefined> = {}
  for (let key of Object.keys(overrides)) {
    saved[key] = process.env[key]
    let value = overrides[key]
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  try {
    await fn()
  } finally {
    for (let [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

function post(headers: Record<string, string>): RequestInit {
  return { method: 'POST', headers, body: '{}', redirect: 'manual' }
}

describe('early cross-origin protection', () => {
  it('rejects unsafe cross-site browser requests', async () => {
    let router = createTestRouter()

    let response = await router.fetch(
      `${BASE}/protected`,
      post({
        Origin: 'https://evil.example',
        'Sec-Fetch-Site': 'cross-site',
      }),
    )

    assert.equal(response.status, 403)
    assert.ok((await response.text()).includes('cross-origin request detected'))
  })

  it('rejects an old-browser cross-origin request when Sec-Fetch-Site is missing', async () => {
    let router = createTestRouter()

    let response = await router.fetch(`${BASE}/protected`, post({ Origin: 'https://evil.example' }))

    assert.equal(response.status, 403)
    assert.ok((await response.text()).includes('cross-origin request detected'))
  })

  it('allows safe methods and requests without provenance headers', async () => {
    let router = createTestRouter()

    let safe = await router.fetch(`${BASE}/protected`, {
      headers: { Origin: 'https://evil.example', 'Sec-Fetch-Site': 'cross-site' },
    })
    assert.equal(safe.status, 200)

    let nonBrowser = await router.fetch(`${BASE}/protected`, { method: 'POST', body: '{}' })
    assert.equal(nonBrowser.status, 200)
  })

  it('bypasses token-API, webhook, callback, and CSP-report endpoints', async () => {
    let router = createTestRouter()

    for (let pathname of ['/webhook', '/app-webhook', '/callback', '/csp-reports', '/api/login']) {
      let response = await router.fetch(`${BASE}${pathname}`, {
        method: 'POST',
        headers: {
          Origin: 'https://service.example',
          'Sec-Fetch-Site': 'cross-site',
          'Content-Type': 'application/json',
        },
        body: '{}',
      })
      assert.equal(response.status, 200, `${pathname} should bypass cop()`)
      assert.equal(await response.text(), 'bypassed')
    }
  })

  it('honors the dynamic configured public origin when Fetch Metadata is absent', async () => {
    let router = createTestRouter()
    let requestUrl = 'http://localhost:44100/protected'
    let headers = { Origin: 'https://tunnel.example' }

    await withEnv(
      { PUBLIC_ORIGIN: undefined, PUBLIC_ORIGIN_FILE: MISSING_ORIGIN_FILE },
      async () => {
        let denied = await router.fetch(requestUrl, { method: 'POST', headers, body: '{}' })
        assert.equal(denied.status, 403, 'an unconfigured tunnel origin must not be trusted')
      },
    )

    await withEnv(
      { PUBLIC_ORIGIN: 'https://tunnel.example', PUBLIC_ORIGIN_FILE: MISSING_ORIGIN_FILE },
      async () => {
        let allowed = await router.fetch(requestUrl, { method: 'POST', headers, body: '{}' })
        assert.equal(allowed.status, 200, 'the configured public origin is trusted')
      },
    )
  })

  it('rejects a cross-site login POST before session middleware runs', async () => {
    let response = await appRouter.fetch(`${BASE}${routes.auth.login.index.href()}`, {
      method: 'POST',
      headers: {
        Origin: 'https://evil.example',
        'Sec-Fetch-Site': 'cross-site',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'email=user%40newapp.com&password=wrong',
      redirect: 'manual',
    })

    assert.equal(response.status, 403)
    assert.ok((await response.text()).includes('cross-origin request detected'))
    assert.equal(response.headers.get('Set-Cookie'), null, 'session middleware must not run')
  })
})
