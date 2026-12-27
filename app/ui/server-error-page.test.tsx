import { before, describe, it } from 'remix/test'
import * as assert from 'remix/assert'
import { Frame } from 'remix/component'
import { createRouter, type Middleware } from 'remix/router'
import { render } from 'remix/middleware/render'

import { requestTimeout } from '../middleware/request-timeout.ts'
import { createMemorySessionStorage } from 'remix/session-storage/memory'

import { createNewappRouter } from '../router.ts'
import { initializeAppDatabase } from '../db.ts'
import { serverError } from './server-error-page.tsx'

const BASE = 'https://remix.run'

describe('Server error page', () => {
  let router: ReturnType<typeof createNewappRouter>

  before(async () => {
    await initializeAppDatabase()
    router = createNewappRouter({ sessionStorage: createMemorySessionStorage() })
    router.get('/__test/throw', () => {
      throw new Error('simulated page failure')
    })
    router.get('/api/__test/throw', async () => {
      throw new Error('simulated API failure')
    })
    router.get('/__test/frame-host', (context) =>
      context.render(
        <main>
          <h1>Host page</h1>
          <Frame src="/__test/throw" fallback={<p>Loading error section</p>} />
        </main>,
      ),
    )
  })

  it('renders an app-styled 500 document and logs the error once', async (t) => {
    let logged = t.mock.method(console, 'error')

    let response = await router.fetch(`${BASE}/__test/throw`)

    assert.equal(response.status, 500)
    assert.match(response.headers.get('Content-Type') ?? '', /text\/html/)
    assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff')
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store')
    assert.ok(response.headers.get('X-Request-Id'), 'the response still carries a request id')

    let html = await response.text()
    assert.ok(html.includes('<!DOCTYPE html>'), 'the browser response is a document')
    assert.ok(html.includes('<html'), 'the shared Document shell renders')
    assert.ok(html.includes('Serverfehler'), 'the page carries localized error copy')
    assert.ok(html.includes('data-server-error="true"'), 'the app-owned error panel rendered')
    assert.ok(html.includes('href="/"'), 'the page offers a route back home')
    assert.ok(!html.includes('simulated page failure'), 'no exception detail leaks into the body')
    assert.equal(logged.mock.callCount(), 1, 'the error handler reports the failure once')
  })

  it('renders a fragment-safe 500 for a frame request', async (t) => {
    let logged = t.mock.method(console, 'error')

    let response = await router.fetch(`${BASE}/__test/throw`, {
      headers: {
        'X-Remix-Frame': 'true',
        Accept: 'text/html',
      },
    })

    assert.equal(response.status, 500)
    assert.match(response.headers.get('Content-Type') ?? '', /text\/html/)
    let html = await response.text()
    assert.ok(html.includes('data-server-error="true"'), 'the frame gets the app-owned panel')
    assert.ok(!html.includes('<!doctype html>'), 'a frame must not receive a full document')
    assert.ok(!html.includes('<html'), 'a frame fragment excludes the document shell')
    assert.equal(logged.mock.callCount(), 1, 'the error handler reports the failure once')
  })

  it('renders the 500 fragment inside a server-rendered frame', async (t) => {
    let logged = t.mock.method(console, 'error')

    let response = await router.fetch(`${BASE}/__test/frame-host`)

    assert.equal(response.status, 200)
    let html = await response.text()
    assert.ok(html.includes('Host page'), 'the surrounding page still renders')
    assert.ok(html.includes('data-server-error="true"'), 'the frame gets the error fragment')
    assert.ok(html.includes('Serverfehler'), 'the frame carries the localized error copy')
    assert.ok(!html.includes('simulated page failure'), 'no exception detail leaks into the frame')
    assert.equal(logged.mock.callCount(), 1, 'the error handler reports the frame failure once')
  })

  it('keeps /api/* failures as JSON through apiJsonErrors()', async (t) => {
    let logged = t.mock.method(console, 'error')

    let response = await router.fetch(`${BASE}/api/__test/throw`, {
      headers: { 'X-Request-Id': 'server-error-api-test-1' },
    })

    assert.equal(response.status, 500)
    assert.match(response.headers.get('Content-Type') ?? '', /application\/json/)
    assert.equal(response.headers.get('Cache-Control'), 'no-store')
    assert.equal(response.headers.get('X-Request-Id'), 'server-error-api-test-1')
    assert.deepEqual(await response.json(), {
      error: 'Internal Server Error',
      code: 'internal_error',
      requestId: 'server-error-api-test-1',
    })
    assert.equal(logged.mock.callCount(), 0, 'apiJsonErrors handles and logs the API failure')
  })

  it('does not report a late failure after requestTimeout answered 504', async (t) => {
    let logged = t.mock.method(console, 'error')
    let release = Promise.withResolvers<void>()
    let timeoutRouter = createRouter({
      middleware: [requestTimeout({ timeoutMs: 20 }), render()],
      errorHandler: serverError,
    })
    timeoutRouter.get('/__test/late-timeout', async (context) => {
      await release.promise
      context.request.signal.throwIfAborted()
      return new Response('late')
    })

    let response = await timeoutRouter.fetch(`${BASE}/__test/late-timeout`)
    assert.equal(response.status, 504)

    // The timed-out action settles after the 504 was already answered. Its
    // cancellation rejection must not be logged as a 500 application failure.
    release.resolve()
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.equal(logged.mock.callCount(), 0, 'the timeout cancellation is not reported as a 500')
  })

  it('does not catch errors thrown by router middleware', async (t) => {
    let logged = t.mock.method(console, 'error')
    let failMiddleware: Middleware = () => {
      throw new Error('middleware failure')
    }
    let middlewareRouter = createRouter({
      middleware: [render(), failMiddleware],
      errorHandler: serverError,
    })

    await assert.rejects(middlewareRouter.fetch(`${BASE}/`), /middleware failure/)
    assert.equal(logged.mock.callCount(), 0, 'the error handler did not run')
  })
})
