import { describe, it, before } from 'remix/test'
import * as assert from 'remix/assert'

import { router } from './test-router.ts'
import { initializeAppDatabase } from './db.ts'
import { createAuthCookieWithCsrfForUser, createCsrfSession } from '../test/utils.ts'
import { routes } from './routes.ts'

// ---------------------------------------------------------------------------
// Frame streaming integration tests
//
// Tests that the frame streaming pipeline works end-to-end:
//   - Fallback content streams before frame content
//   - Resolved frames are wrapped in <template> tags
//   - Fragment endpoints render without Layout/Document wrappers
//   - Unauthenticated requests to fragments are redirected
//
// Patterned after frames-demo's router.test.ts.
// ---------------------------------------------------------------------------

const BASE = 'https://remix.run'

// ── Streaming helpers ──────────────────────────────────────────

async function* readChunks(stream: ReadableStream<Uint8Array>): AsyncGenerator<string, void, void> {
  let reader = stream.getReader()
  let decoder = new TextDecoder()

  try {
    while (true) {
      let { done, value } = await reader.read()
      if (done) break
      yield decoder.decode(value, { stream: true })
    }

    // Flush decoder state
    let final = decoder.decode()
    if (final) yield final
  } finally {
    reader.releaseLock()
  }
}

async function readUntil(
  chunks: AsyncGenerator<string, void, void>,
  predicate: (html: string) => boolean,
): Promise<string> {
  let html = ''

  while (true) {
    let result = await chunks.next()
    assert.equal(result.done, false, 'Stream ended before predicate was satisfied')
    html += result.value
    if (predicate(html)) return html
  }
}

function countTemplates(html: string): number {
  return html.match(/<template\b/g)?.length ?? 0
}

// ── Admin shell + nested frame streaming ───────────────────────

describe('Admin page — blocking shell, streamed regions', () => {
  let adminCookie: string

  before(async () => {
    await initializeAppDatabase()

    let result = await createAuthCookieWithCsrfForUser('admin@newapp.com')
    adminCookie = result?.cookie ?? ''
  })

  it('renders the shell inline without a shell fallback', async () => {
    let response = await router.fetch(`${BASE}/admin`, {
      headers: { Cookie: adminCookie },
    })

    assert.equal(response.status, 200)
    assert.ok(response.body, 'Response body stream should be available')

    let chunks = readChunks(response.body)

    // The shell's self-relay frame is blocking, so its content (sidebar +
    // dashboard) is in the first chunk; the nested stats/activity frames are
    // the first regions still pending.
    let initial = await readUntil(chunks, (html) =>
      html.includes('Server-Statistiken werden geladen'),
    )
    assert.ok(initial.includes('Chat-Protokolle'), 'admin shell content must be inline')
    assert.ok(initial.includes('Listen'), 'Listen nav item must be inline')
    assert.ok(initial.includes('Client-Test'), 'Client-Test nav item must be inline')
    assert.ok(
      !initial.includes('Inhalt wird geladen'),
      'the shell frame must not fall back to a loading slot',
    )
    assert.equal(
      countTemplates(initial),
      0,
      'nested frames have not resolved in the blocking-shell chunk',
    )
  })

  it('ships both deferred fallbacks and resolves neither section frame server-side', async () => {
    let response = await router.fetch(`${BASE}/admin`, {
      headers: { Cookie: adminCookie },
    })

    assert.ok(response.body)
    let chunks = readChunks(response.body)

    // Both nested skeletons ship in the first (blocking-shell) chunk, while the
    // shell itself renders inline (no fallback, no resolved nested template).
    let fallbackChunk = await readUntil(chunks, (html) =>
      html.includes('Server-Statistiken werden geladen'),
    )
    assert.ok(
      fallbackChunk.includes('Letzte Aktivitäten werden geladen'),
      'both nested fallbacks are in the first chunk',
    )
    assert.ok(fallbackChunk.includes('Chat-Protokolle'), 'the dashboard shell content is inline')
    assert.equal(countTemplates(fallbackChunk), 0, 'no nested frame has resolved yet')

    // Both section frames are `loading="lazy"`: the server emits the fallback
    // and frame metadata only, and `run()` fetches each fragment when it nears
    // the viewport. Resolving them here would restore the two eager fragment
    // renders the lazy adoption removed (request counts are pinned in
    // app/actions/admin/fragments/lazy-frames.test.e2e.ts).
    let html = fallbackChunk
    for await (let chunk of chunks) html += chunk

    assert.ok(html.includes('System &amp; Aktivität'), 'the frame section heading should render')
    assert.equal(countTemplates(html), 0, 'lazy frames are resolved by run(), not the server')
    assert.ok(!html.includes('Betriebszeit'), 'the stats payload must not be inlined')
    assert.ok(
      !html.includes('Neue Chat-Konversation erstellt'),
      'the recent-activity payload must not be inlined',
    )
  })

  it('renders the lists shell inline without a shell fallback', async () => {
    let result = await createAuthCookieWithCsrfForUser('user@newapp.com')
    assert.ok(result?.cookie, 'user session must be created')

    let response = await router.fetch(`${BASE}/lists`, {
      headers: { Cookie: result.cookie },
    })
    assert.equal(response.status, 200)
    assert.ok(response.body)

    let initial = await readUntil(readChunks(response.body), (html) => html.includes('Neue Liste'))
    assert.ok(initial.includes('Neue Liste'), 'lists shell content must be inline')
    assert.ok(!initial.includes('Inhalt wird geladen'), 'the lists shell frame must be blocking')
  })
})

// ── Fragment endpoint tests ────────────────────────────────────

describe('Fragment endpoints — standalone rendering', () => {
  let adminCookie: string

  before(async () => {
    let adminResult = await createAuthCookieWithCsrfForUser('admin@newapp.com')
    adminCookie = adminResult?.cookie ?? ''
  })

  it('/admin/fragments/stats renders without Layout wrapper', async () => {
    let response = await router.fetch(`${BASE}/admin/fragments/stats`, {
      headers: { Cookie: adminCookie },
    })

    assert.equal(response.status, 200)
    let html = await response.text()

    // Fragment should NOT have the outer Document wrapper.
    // Note: createHtmlResponse always adds <!DOCTYPE html>, so we only
    // check that <html> is absent (meaning no Document component).
    assert.ok(!html.includes('<html'), 'Stats fragment should not contain <html>')
    // Fragment should contain stats content
    assert.ok(html.includes('Server'), 'Stats fragment should contain server info')
    assert.ok(html.includes('Betriebszeit'), 'Stats fragment should contain Betriebszeit')
  })

  it('/admin/fragments/recent-activity renders without Layout wrapper', async () => {
    let response = await router.fetch(`${BASE}/admin/fragments/recent-activity`, {
      headers: { Cookie: adminCookie },
    })

    assert.equal(response.status, 200)
    let html = await response.text()

    assert.ok(!html.includes('<html'), 'Activity fragment should not contain <html>')
    assert.ok(html.includes('Letzte Aktivitäten'), 'Activity fragment should have heading')
    assert.ok(html.includes('erstellt'), 'Activity fragment should show activity items')
  })

  it('fragment endpoints reject unauthenticated requests', async () => {
    let statsRes = await router.fetch(`${BASE}/admin/fragments/stats`, {
      redirect: 'manual',
    })
    assert.equal(statsRes.status, 302, 'Unauthenticated stats request should redirect')

    let activityRes = await router.fetch(`${BASE}/admin/fragments/recent-activity`, {
      redirect: 'manual',
    })
    assert.equal(activityRes.status, 302, 'Unauthenticated activity request should redirect')
  })
})

// ---------------------------------------------------------------------------
// CSRF protection
// ---------------------------------------------------------------------------

describe('CSRF protection', () => {
  // -----------------------------------------------------------------------
  // POST without CSRF token
  // -----------------------------------------------------------------------

  it('POST /login without CSRF token returns 403', async () => {
    // Arrange: make a POST to login without _csrf in the body
    let response = await router.fetch(`${BASE}${routes.auth.login.index.href()}`, {
      method: 'POST',
      body: new URLSearchParams({ email: 'admin@newapp.com', password: 'admin123' }),
      redirect: 'manual',
    })

    // Assert: CSRF middleware rejects the request
    assert.equal(response.status, 403, 'should reject POST without CSRF token')
  })

  // -----------------------------------------------------------------------
  // POST with valid CSRF token passes through
  // -----------------------------------------------------------------------

  it('POST /login with valid CSRF token passes through', async () => {
    // Arrange: get a CSRF token + session cookie from the login page
    let { cookie, csrfToken } = await createCsrfSession(`${BASE}${routes.auth.login.index.href()}`)

    // Act: use the token in a POST request
    let response = await router.fetch(`${BASE}${routes.auth.login.index.href()}`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: new URLSearchParams({
        email: 'admin@newapp.com',
        password: process.env.SEED_ADMIN_PASSWORD!,
        _csrf: csrfToken,
      }),
      redirect: 'manual',
    })

    // Assert: request passes CSRF validation
    // (status is 303 because login succeeded, not 403 from CSRF)
    assert.equal(response.status, 303, 'POST with valid CSRF token should pass through')
  })

  // -----------------------------------------------------------------------
  // GET without CSRF token passes through
  // -----------------------------------------------------------------------

  it('GET /login passes through without CSRF validation', async () => {
    // Arrange & Act: GET requests should not require CSRF token
    let response = await router.fetch(`${BASE}${routes.auth.login.index.href()}`)

    // Assert: CSRF middleware does not block GET requests
    assert.equal(response.status, 200, 'GET should pass through without CSRF validation')
  })

  // -----------------------------------------------------------------------
  // CSRF token in login form matches session token
  // -----------------------------------------------------------------------

  it('CSRF token rendered in login form HTML matches the session token', async () => {
    // Arrange: fetch the login page and extract both cookie + token from the same session
    let { cookie, csrfToken } = await createCsrfSession(`${BASE}${routes.auth.login.index.href()}`)

    // Act: use the extracted token + cookie pair in a login POST
    let loginResponse = await router.fetch(`${BASE}${routes.auth.login.index.href()}`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: new URLSearchParams({
        email: 'admin@newapp.com',
        password: process.env.SEED_ADMIN_PASSWORD!,
        _csrf: csrfToken,
      }),
      redirect: 'manual',
    })

    // Assert: the token from the HTML form is valid for the session
    // A 303 means login succeeded, proving the CSRF token matched
    assert.equal(
      loginResponse.status,
      303,
      'CSRF token from HTML form should match session token and allow POST',
    )
  })
})

// ---------------------------------------------------------------------------
// Document shell — client-owned theme attribute
// ---------------------------------------------------------------------------

describe('Document shell — client-owned theme attribute', () => {
  it('marks data-theme for preservation across document reconciliation', async () => {
    // Arrange & Act: fetch the full document (not a fragment).
    let response = await router.fetch(`${BASE}/`)
    assert.equal(response.status, 200)
    let html = await response.text()

    // Assert: <html> opts `data-theme` into frame/document reconciliation.
    // The theme is client-owned (inline script + ThemeToggle write
    // `document.documentElement`), so without `data-rmx-preserve-attrs`
    // (remix #11895) a reconcile restores the server-rendered value and wipes
    // an OS-preference theme that never wrote the cookie.
    assert.ok(
      html.includes('data-rmx-preserve-attrs="data-theme"'),
      'document <html> must preserve data-theme across reconciliation',
    )
    assert.match(
      html,
      /@keyframes app-panel-enter\s*\{/,
      'shell must carry the panel entrance keyframes',
    )
  })

  it('keeps the preserve list while seeding the cookie-selected theme', async () => {
    // Arrange & Act: request the document with an explicit dark-theme cookie.
    let response = await router.fetch(`${BASE}/`, {
      headers: { Cookie: 'theme=dark' },
    })
    assert.equal(response.status, 200)
    let html = await response.text()

    // Assert: the preserve list is independent of the selected theme, and the
    // cookie still seeds the initial value so the first paint matches.
    assert.ok(
      html.includes('data-rmx-preserve-attrs="data-theme"'),
      'preserve list must be present regardless of the selected theme',
    )
    assert.ok(html.includes('data-theme="dark"'), 'cookie theme should seed the initial value')
    assert.match(
      html,
      /html\[data-theme="dark"\]\s*\{\s*color-scheme:\s*dark;?\s*\}/,
      'explicit dark should also set the used color-scheme',
    )
  })

  it('seeds an explicit light theme and its color-scheme', async () => {
    let response = await router.fetch(`${BASE}/`, {
      headers: { Cookie: 'theme=light' },
    })
    assert.equal(response.status, 200)
    let html = await response.text()

    assert.ok(
      html.includes('data-theme="light"'),
      'cookie theme should seed the explicit light value',
    )
    assert.match(
      html,
      /html\[data-theme="light"\]\s*\{\s*color-scheme:\s*light;?\s*\}/,
      'explicit light should also set the used color-scheme',
    )
  })
})

// ---------------------------------------------------------------------------
// App-owned not-found response
// ---------------------------------------------------------------------------

describe('Unmatched routes', () => {
  it('renders a styled 404 document instead of the router default', async () => {
    let response = await router.fetch(`${BASE}/this-route-does-not-exist`)

    assert.equal(response.status, 404)
    assert.match(response.headers.get('Content-Type') ?? '', /text\/html/)
    let html = await response.text()
    assert.ok(html.includes('<html'), 'the browser response must be a document')
    assert.ok(html.includes('Seite nicht gefunden'), 'the document carries localized copy')
    assert.ok(html.includes('data-not-found="true"'), 'the styled app-owned panel rendered')
    assert.ok(html.includes('href="/"'), 'the page offers a route back home')
    assert.ok(!html.includes('Not Found: /this-route-does-not-exist'))
  })

  it('renders a fragment-safe 404 for a frame request', async () => {
    let response = await router.fetch(`${BASE}/this-frame-route-does-not-exist`, {
      headers: {
        'X-Remix-Frame': 'true',
        Accept: 'text/html',
      },
    })

    assert.equal(response.status, 404)
    assert.match(response.headers.get('Content-Type') ?? '', /text\/html/)
    let html = await response.text()
    assert.ok(html.includes('data-not-found="true"'), 'the frame gets the app-owned panel')
    assert.ok(!html.includes('<!doctype html>'), 'a frame must not receive a full document')
    assert.ok(!html.includes('<html'), 'a frame fragment excludes the document shell')
  })

  it('keeps a JSON 404 for JSON clients', async () => {
    let response = await router.fetch(`${BASE}/this-api-route-does-not-exist`, {
      headers: { Accept: 'application/json' },
    })

    assert.equal(response.status, 404)
    assert.match(response.headers.get('Content-Type') ?? '', /application\/json/)
    assert.deepEqual(await response.json(), { error: 'Not Found' })
  })
})
