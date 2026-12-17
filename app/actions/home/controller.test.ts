import { describe, it, before } from 'remix/test'
import * as assert from 'remix/assert'

import { router } from '../../test-router.ts'
import { legal, routes } from '../../routes.ts'
import { db, initializeAppDatabase } from '../../db.ts'

const BASE = 'https://remix.run'

// Home page landing surface: metadata, self-hosted fonts, the AI section and
// the legal pages linked from its footer.
describe('Home page — landing surface', () => {
  before(async () => {
    await initializeAppDatabase()
  })

  it('renders a descriptive title, meta description and social tags', async () => {
    let response = await router.fetch(`${BASE}${routes.home.href()}`)
    assert.equal(response.status, 200, 'home page should render')
    let html = await response.text()
    assert.ok(html.includes('<meta name="description"'), 'description meta tag should be present')
    assert.ok(html.includes('property="og:title"'), 'og:title should be present')
    assert.ok(html.includes('Terminplanung'), 'title should describe the product')
  })

  it('does not reference third-party font CDNs', async () => {
    let response = await router.fetch(`${BASE}${routes.home.href()}`)
    let html = await response.text()
    assert.ok(!html.includes('fonts.googleapis.com'), 'no fonts.googleapis.com')
    assert.ok(!html.includes('fonts.gstatic.com'), 'no fonts.gstatic.com')
    assert.ok(html.includes('/fonts/fonts.css'), 'self-hosted font stylesheet should be linked')
  })

  it('serves the self-hosted font stylesheet from /fonts', async () => {
    let response = await router.fetch(`${BASE}/fonts/fonts.css`)
    assert.equal(response.status, 200, 'font stylesheet should be served')
    assert.ok(
      (response.headers.get('Content-Type') ?? '').includes('text/css'),
      'font stylesheet should be text/css',
    )
    let css = await response.text()
    assert.ok(css.includes("font-family: 'Inter'"), 'stylesheet should declare Inter')
    assert.ok(
      css.includes("font-family: 'JetBrains Mono'"),
      'stylesheet should declare JetBrains Mono',
    )
  })

  it('serves the self-hosted woff2 files', async () => {
    for (let file of ['inter.woff2', 'jetbrains-mono.woff2']) {
      let response = await router.fetch(`${BASE}/fonts/${file}`)
      assert.equal(response.status, 200, `${file} should be served`)
      assert.ok(
        (response.headers.get('Content-Type') ?? '').includes('font/woff2'),
        `${file} should be served as font/woff2`,
      )
    }
  })

  it('serves byte ranges and ignores unsupported range units for woff2 files', async () => {
    let url = `${BASE}/fonts/inter.woff2`
    let full = await router.fetch(url)
    assert.equal(full.status, 200, 'woff2 should be served in full')
    let length = Number(full.headers.get('Content-Length'))
    assert.ok(Number.isFinite(length) && length > 0, 'woff2 should have a content length')

    let partial = await router.fetch(url, { headers: { Range: 'bytes=0-9' } })
    assert.equal(partial.status, 206, 'a byte range should return partial content')
    assert.equal(partial.headers.get('Content-Range'), `bytes 0-9/${length}`)
    assert.equal((await partial.arrayBuffer()).byteLength, 10, 'partial body should be ten bytes')

    let unsupported = await router.fetch(url, { headers: { Range: 'items=0-9' } })
    assert.equal(unsupported.status, 200, 'unsupported range units should be ignored')

    let emptySuffix = await router.fetch(url, { headers: { Range: 'bytes=-0' } })
    assert.equal(emptySuffix.status, 416, 'an empty suffix range should be unsatisfiable')
    assert.equal(emptySuffix.headers.get('Content-Range'), `bytes */${length}`)
  })

  it('revalidates static font ETags with a strong If-None-Match validator', async () => {
    let url = `${BASE}/fonts/inter.woff2`
    let first = await router.fetch(url)
    assert.equal(first.status, 200, 'woff2 should be served')
    let etag = first.headers.get('ETag')
    assert.ok(etag, 'static files should emit an ETag')
    assert.ok(etag.startsWith('W/"'), 'static files should emit a weak ETag')

    let revalidated = await router.fetch(url, {
      headers: { 'If-None-Match': etag.slice(2) },
    })
    assert.equal(revalidated.status, 304, 'a strong validator should match the weak ETag')
    assert.equal(revalidated.headers.get('ETag'), etag, '304 should echo the ETag')
  })

  it('renders the legal pages and the footer links to them', async () => {
    let pages: Array<[string, string]> = [
      [legal.impressum.href(), 'Impressum'],
      [legal.datenschutz.href(), 'Datenschutzerklärung'],
    ]
    for (let [href, heading] of pages) {
      let response = await router.fetch(`${BASE}${href}`)
      assert.equal(response.status, 200, `${href} should render`)
      let html = await response.text()
      assert.ok(html.includes(heading), `${href} should show its heading`)
    }

    let home = await router.fetch(`${BASE}${routes.home.href()}`)
    let html = await home.text()
    assert.ok(html.includes(legal.impressum.href()), 'home footer should link the Impressum')
    assert.ok(html.includes(legal.datenschutz.href()), 'home footer should link the Datenschutz')
  })

  it('highlights the AI assistance section without fabricated social proof', async () => {
    let response = await router.fetch(`${BASE}${routes.home.href()}`)
    let html = await response.text()
    assert.ok(html.includes('id="ki-assistenz"'), 'AI assistance section should be present')
    assert.ok(!html.includes('12+'), 'should not claim a fabricated customer count')
    assert.ok(html.includes('Keine Tracker Dritter'), 'should show verifiable trust facts')
  })

  it('bootstraps the theme from the OS preference when none is chosen', async () => {
    let response = await router.fetch(`${BASE}${routes.home.href()}`)
    let html = await response.text()
    assert.ok(
      html.includes('prefers-color-scheme: dark'),
      'theme bootstrap should read the OS colour-scheme preference',
    )
    assert.ok(html.includes("localStorage.getItem('theme')"), 'explicit choice should win')
  })

  it('renders the home page style block inside the document head', async () => {
    let response = await router.fetch(`${BASE}${routes.home.href()}`)
    let html = await response.text()
    let headStart = html.indexOf('<head>')
    let headEnd = html.indexOf('</head>')
    let homeVariable = html.indexOf('--home-accent-amber:')
    let brandVariable = html.indexOf('--rmx-color-brand-accent:')
    assert.ok(headStart !== -1 && headEnd > headStart, 'document should have a head')
    assert.ok(
      homeVariable > headStart && homeVariable < headEnd,
      'home style variables should be defined inside <head>',
    )
    assert.ok(
      brandVariable > headStart && brandVariable < headEnd,
      'the shared brand tokens should be emitted inside <head>',
    )
    assert.ok(
      !html.slice(headEnd).includes('<style>'),
      'the home page should not add a <style> element to the body',
    )
  })

  it('hides the decorative hero mockup from assistive technology', async () => {
    let response = await router.fetch(`${BASE}${routes.home.href()}`)
    let html = await response.text()
    assert.ok(html.includes('aria-hidden="true"'), 'decorative hero visual should be aria-hidden')
  })
})

describe('Health endpoint', () => {
  it('reports ready with a no-store cache policy', async () => {
    let response = await router.fetch(`${BASE}${routes.health.href()}`)
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('Cache-Control'), 'no-store')
    assert.deepEqual(await response.json(), { status: 'ok' })
  })

  it('reports unavailable when the database check fails', async (t) => {
    t.mock.method(db, 'exec', async () => {
      throw new Error('database offline')
    })

    let response = await router.fetch(`${BASE}${routes.health.href()}`)
    assert.equal(response.status, 503)
    assert.equal(response.headers.get('Cache-Control'), 'no-store')
    assert.deepEqual(await response.json(), { status: 'unavailable' })
  })
})

// Remix #12190: a HEAD request with no HEAD/ANY route is served by the most
// specific GET match, and the router strips the body AFTER router middleware
// (fetch-router router.ts dispatchRouter/headResponse). The app declares no
// head() routes and no middleware reads response bodies; this pins the
// contract so a future middleware cannot silently diverge for HEAD.
describe('HEAD requests served by the GET fallback', () => {
  before(async () => {
    await initializeAppDatabase()
  })

  it('returns the GET status and headers with no body, running middleware once', async (t) => {
    // A unique query keeps this request's log line distinct from any other
    // `GET /` in the worker; the home route ignores it.
    let probe = '?head-fallback-probe=1'

    // Spy only for the duration of one request, so a background log from an
    // earlier test cannot be attributed to this one.
    async function fetchAndCount(
      method: 'GET' | 'HEAD',
      url: string,
      path: string,
    ): Promise<Response> {
      let logSpy = t.mock.method(console, 'log')
      try {
        let response = await router.fetch(url, method === 'HEAD' ? { method } : undefined)
        let matching = logSpy.mock.calls
          .flatMap((call) => call.arguments)
          .filter((arg): arg is string => typeof arg === 'string')
          .filter((arg) => {
            try {
              let entry = JSON.parse(arg) as {
                event?: string
                method?: string
                path?: string
              }
              return (
                entry.event === 'http.request' && entry.method === method && entry.path === path
              )
            } catch {
              return false
            }
          })
        assert.equal(
          matching.length,
          1,
          `${method} ${path} should run the middleware chain once (saw ${matching.length}: ${matching.join(' | ')})`,
        )
        return response
      } finally {
        logSpy.mock.restore()
      }
    }

    // A HEAD request is its own request, so the per-request session cookie and
    // CSP nonce differ by design. Every other header must be the GET response's
    // header, proving the body strip happens after router middleware.
    function stableHeaders(response: Response): Array<[string, string]> {
      return [...response.headers.entries()]
        .filter(([name]) => name !== 'set-cookie' && name !== 'x-request-id')
        .map(([name, value]) => [
          name,
          name === 'content-security-policy' ? value.replace(/nonce-[^']+/g, 'nonce-*') : value,
        ])
    }

    for (let path of ['/', '/health']) {
      let url = `${BASE}${path}${probe}`
      let get = await fetchAndCount('GET', url, path)
      assert.equal(get.status, 200, `GET ${path} should succeed`)
      let getHeaders = stableHeaders(get)
      // The home document is a stream; release it before the HEAD request.
      await get.body?.cancel()

      let head = await fetchAndCount('HEAD', url, path)
      assert.equal(head.status, get.status, `HEAD ${path} must reuse the GET status`)
      assert.deepEqual(
        stableHeaders(head),
        getHeaders,
        `HEAD ${path} must reuse the GET headers (router middleware sees the GET response)`,
      )
      assert.equal(head.body, null, `HEAD ${path} must have no body`)
    }
  })
})
