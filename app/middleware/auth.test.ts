import { describe, it, before } from 'remix/test'
import * as assert from 'remix/assert'
import type { RequestContext } from 'remix/router'
import { Auth } from 'remix/middleware/auth'
import type { AuthState } from 'remix/middleware/auth'

import type { User } from '../data/schema.ts'
import { requireAuth } from './auth.ts'
import { router } from '../test-router.ts'
import { createCsrfSession, extractCookie } from '../../test/utils.ts'
import { routes } from '../routes.ts'
import { initializeAppDatabase } from '../db.ts'
import { pool } from '../../test/pool.ts'
import { createSession } from 'remix/session'
import { serializeSessionCookie, sessionStorage } from './session.ts'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function createMockAuth(overrides: Partial<AuthState<User>> = {}): AuthState<User> {
  return {
    ok: true,
    identity: { id: 1, role: 'customer', email: 'user@test.com' } as User,
    method: 'session',
    ...overrides,
  } as AuthState<User>
}

function createMockContext(
  auth: AuthState<User> | undefined,
  url = 'https://remix.run/protected',
  headers?: Record<string, string>,
  init?: RequestInit,
): RequestContext {
  return {
    get: (key: symbol) => {
      if (key === Auth) return auth
      return undefined
    },
    set: (_key: object, value: unknown) => {
      if (_key === Auth) auth = value as AuthState<User> | undefined
    },
    has: () => true,
    url: new URL(url),
    request: new Request(url, {
      ...init,
      ...(headers !== undefined ? { headers } : {}),
    }),
  } as unknown as RequestContext
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('requireAuth middleware', () => {
  // -----------------------------------------------------------------------
  // Missing auth middleware detection
  // -----------------------------------------------------------------------

  it('throws if auth() middleware has not been registered', async () => {
    let middleware = requireAuth()
    let context = createMockContext(undefined)

    try {
      await middleware(context, async () => new Response('ok'))
      assert.fail('Expected error to be thrown')
    } catch (error) {
      assert.ok(error instanceof Error, 'should throw an Error')
      assert.equal(
        (error as Error).message,
        'Auth state not found. Make sure auth() middleware runs before requireAuth().',
        'should have correct error message',
      )
    }
  })

  // -----------------------------------------------------------------------
  // Unauthenticated user gets 302 redirect
  // -----------------------------------------------------------------------

  it('redirects unauthenticated users to /login with returnTo', async () => {
    let middleware = requireAuth()
    let context = createMockContext(createMockAuth({ ok: false }))

    let response = await middleware(context, async () => new Response('ok'))

    assert.ok(response, 'should return a response')
    assert.equal(response!.status, 302, 'should return 302 redirect')
    let location = response!.headers.get('Location')
    assert.ok(location?.startsWith(routes.auth.login.index.href()), 'should redirect to login')
    assert.ok(location?.includes('returnTo='), 'should include captured return path')
    assert.ok(location?.includes('%2Fprotected'), 'returnTo should be the original URL path')
  })

  it('includes returnTo when original URL has returnTo param', async () => {
    let middleware = requireAuth()
    let context = createMockContext(
      createMockAuth({ ok: false }),
      'https://remix.run/protected?returnTo=%2Fsomething',
    )

    let response = await middleware(context, async () => new Response('ok'))

    assert.ok(response, 'should return a response')
    assert.equal(response!.status, 302)
    assert.equal(
      response!.headers.get('Location'),
      `${routes.auth.login.index.href()}?returnTo=%2Fsomething`,
      'should preserve returnTo parameter',
    )
  })

  it('preserves the full GET path and query string in returnTo', async () => {
    let middleware = requireAuth()
    let context = createMockContext(
      createMockAuth({ ok: false }),
      'https://remix.run/lists?offset=20&filter=alpha',
    )

    let response = await middleware(context, async () => new Response('ok'))

    assert.equal(response!.status, 302)
    let location = new URL(response!.headers.get('Location')!, 'https://remix.run')
    assert.equal(
      location.searchParams.get('returnTo'),
      '/lists?offset=20&filter=alpha',
      'should preserve query state so the user returns to the same view',
    )
  })

  it('omits returnTo for non-GET requests so login never redirects to a mutation URL', async () => {
    let middleware = requireAuth()
    let context = createMockContext(
      createMockAuth({ ok: false }),
      'https://remix.run/notifications/1/read',
      undefined,
      { method: 'POST' },
    )

    let response = await middleware(context, async () => new Response('ok'))

    assert.equal(response!.status, 302)
    assert.equal(
      response!.headers.get('Location'),
      routes.auth.login.index.href(),
      'a POST-only action path must not become the post-login GET target',
    )
  })

  it('uses custom redirectTo when configured', async () => {
    let middleware = requireAuth({ redirectTo: '/custom-login' })
    let context = createMockContext(createMockAuth({ ok: false }))

    let response = await middleware(context, async () => new Response('ok'))

    assert.ok(response, 'should return a response')
    assert.equal(response!.status, 302)
    let location = response!.headers.get('Location')
    assert.ok(location?.startsWith('/custom-login'), 'should redirect to custom login page')
    assert.ok(location?.includes('returnTo='), 'should include captured return path')
  })

  // -----------------------------------------------------------------------
  // Subframe requests (both X-Remix-Frame and X-Remix-Target) get a 401
  // fragment so the frame runtime can route the top frame to login.
  // -----------------------------------------------------------------------

  it('returns a 401 fragment for a subframe request (frame + target headers)', async () => {
    let middleware = requireAuth()
    let context = createMockContext(createMockAuth({ ok: false }), 'https://remix.run/protected', {
      'X-Remix-Frame': 'true',
      'X-Remix-Target': 'admin-content',
    })

    let response = await middleware(context, async () => new Response('ok'))

    assert.ok(response, 'should return a response')
    assert.equal(response!.status, 401, 'should return 401 for subframe requests')
    assert.ok(
      response!.headers.get('Content-Type')?.includes('text/html'),
      'should return an HTML fragment',
    )
    let text = await response!.text()
    assert.ok(text.includes('Not authorized'), 'fragment should contain the not-authorized message')
    assert.equal(response!.headers.get('Location'), null, 'should not redirect a subframe request')
  })

  it('redirects to login when X-Remix-Frame is present without X-Remix-Target', async () => {
    let middleware = requireAuth()
    let context = createMockContext(createMockAuth({ ok: false }), 'https://remix.run/protected', {
      'X-Remix-Frame': 'true',
    })

    let response = await middleware(context, async () => new Response('ok'))

    assert.ok(response, 'should return a response')
    assert.equal(response!.status, 302, 'should redirect to login for a top-frame request')
    let location = response!.headers.get('Location')
    assert.ok(location?.startsWith(routes.auth.login.index.href()), 'should redirect to login')
    assert.ok(location?.includes('returnTo='), 'should include captured return path')
  })

  // -----------------------------------------------------------------------
  // Authenticated user passes through
  // -----------------------------------------------------------------------

  it('allows authenticated users to pass through', async () => {
    let middleware = requireAuth()
    let userAuth = createMockAuth({
      ok: true,
      identity: { id: 1, role: 'customer' } as User,
    })
    let context = createMockContext(userAuth)
    let nextCalled = false

    let response = await middleware(context, async () => {
      nextCalled = true
      return new Response('protected content')
    })

    assert.ok(nextCalled, 'should call next()')
    assert.ok(response, 'should return a response')
    assert.equal(response!.status, 200, 'should return 200')
    let text = await response!.text()
    assert.equal(text, 'protected content', 'should return handler response')
  })
})

// ---------------------------------------------------------------------------
// Auth + CSRF integration
// ---------------------------------------------------------------------------

const BASE = 'https://remix.run'

describe('Auth + CSRF integration', () => {
  before(async () => {
    await initializeAppDatabase()
  })

  it('session.regenerateId() is called on successful login', async () => {
    // Arrange: get CSRF token and session cookie from login page
    let { cookie, csrfToken } = await createCsrfSession(`${BASE}${routes.auth.login.index.href()}`)

    // Act: login with valid admin credentials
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

    // Assert: successful login (303) with a new session cookie
    assert.equal(response.status, 303)
    let newCookie = extractCookie(response)
    assert.ok(newCookie, 'should return a new session cookie')
    assert.notEqual(newCookie, cookie, 'session ID should change after regenerateId()')
  })

  it('CSRF token is stored in session after a GET request', async () => {
    // Arrange & Act: make a GET request that triggers csrf() middleware
    let { cookie, csrfToken } = await createCsrfSession(`${BASE}${routes.auth.login.index.href()}`)

    // Assert: session cookie and CSRF token are created
    assert.ok(cookie.startsWith('session='), 'should have a session cookie')
    assert.equal(csrfToken.length, 64, 'CSRF token should be 64 characters')
    assert.ok(/^[0-9a-f]{64}$/.test(csrfToken), 'CSRF token should be a hex string')
  })

  it('CSRF token from GET can be used for subsequent POST requests', async () => {
    // Arrange: extract token + cookie from login page
    let { cookie, csrfToken } = await createCsrfSession(`${BASE}${routes.auth.login.index.href()}`)

    // Act: use the same token + cookie in a login POST
    let response = await router.fetch(`${BASE}${routes.auth.login.index.href()}`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: new URLSearchParams({
        email: 'user@newapp.com',
        password: process.env.SEED_USER_PASSWORD!,
        _csrf: csrfToken,
      }),
      redirect: 'manual',
    })

    // Assert: token was valid, login succeeds
    assert.equal(response.status, 303, 'POST with valid CSRF token should succeed')
  })

  it('redirects an unauthenticated GET to login with the full path and query', async () => {
    let response = await router.fetch(`${BASE}/lists?offset=20&filter=alpha`, {
      redirect: 'manual',
    })

    assert.equal(response.status, 302)
    let location = new URL(response.headers.get('Location')!, BASE)
    assert.equal(location.pathname, routes.auth.login.index.href())
    assert.equal(location.searchParams.get('returnTo'), '/lists?offset=20&filter=alpha')
  })

  it('redirects an unauthenticated POST mutation to login without returnTo', async () => {
    let { cookie, csrfToken } = await createCsrfSession(`${BASE}${routes.auth.login.index.href()}`)

    let response = await router.fetch(`${BASE}${routes.notifications.markRead.href({ id: 1 })}`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: new URLSearchParams({ _csrf: csrfToken }),
      redirect: 'manual',
    })

    assert.equal(response.status, 302)
    assert.equal(
      response.headers.get('Location'),
      routes.auth.login.index.href(),
      'a POST-only action path must not be offered as a post-login GET target',
    )
  })

  it('rejects a foreign Origin in csrf() even when cop() sees same-origin Fetch Metadata', async () => {
    let { cookie, csrfToken } = await createCsrfSession(`${BASE}${routes.auth.login.index.href()}`)

    let response = await router.fetch(`${BASE}${routes.auth.login.index.href()}`, {
      method: 'POST',
      headers: {
        Cookie: cookie,
        Origin: 'https://evil.example',
        // The early cop() layer trusts Fetch Metadata over Origin; this proves
        // the later csrf() origin resolver still rejects a mismatched Origin.
        'Sec-Fetch-Site': 'same-origin',
      },
      body: new URLSearchParams({
        email: 'admin@newapp.com',
        password: process.env.SEED_ADMIN_PASSWORD!,
        _csrf: csrfToken,
      }),
      redirect: 'manual',
    })

    assert.equal(response.status, 403, 'a foreign origin must be rejected')
    assert.ok(
      (await response.text()).includes('invalid CSRF origin'),
      'the origin layer must run before token acceptance',
    )
  })

  it('allows a token-bearing POST with no Origin (deliberate missing-origin policy)', async () => {
    // `skip-csrf.ts` keeps the vendor default `allowMissingOrigin: true`: a
    // non-browser client that omits provenance headers still needs the token.
    // If that policy is ever tightened, this test is the deliberate tripwire.
    let { cookie, csrfToken } = await createCsrfSession(`${BASE}${routes.auth.login.index.href()}`)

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

    assert.equal(response.status, 303, 'missing origin is allowed when the token is valid')
  })
})

// ---------------------------------------------------------------------------
// Session token_version invalidation
// ---------------------------------------------------------------------------

describe('Session token_version invalidation', () => {
  before(async () => {
    await initializeAppDatabase()
  })

  it('session without tv is treated as unauthenticated', async () => {
    let result = await pool.query('SELECT id FROM users WHERE email = $1', ['user@newapp.com'])
    let userId = result.rows[0]?.id as number | undefined
    if (!userId) throw new Error('Test user not found')

    let session = createSession()
    session.set('auth', { userId })
    let sid = await sessionStorage.save(session)
    if (!sid) throw new Error('sessionStorage.save returned null')

    let cookie = (await serializeSessionCookie(sid)).split(';')[0]!

    let response = await router.fetch(`${BASE}${routes.settings.index.href()}`, {
      headers: { Cookie: cookie },
      redirect: 'manual',
    })

    assert.equal(response.status, 302, 'should redirect to login when tv is missing')
    let location = response.headers.get('Location')
    assert.ok(location?.startsWith(routes.auth.login.index.href()), 'should redirect to login')
  })

  it('session with wrong tv is treated as unauthenticated', async () => {
    let result = await pool.query('SELECT id FROM users WHERE email = $1', ['user@newapp.com'])
    let userId = result.rows[0]?.id as number | undefined
    if (!userId) throw new Error('Test user not found')

    let session = createSession()
    session.set('auth', { userId, tv: 999 })
    let sid = await sessionStorage.save(session)
    if (!sid) throw new Error('sessionStorage.save returned null')

    let cookie = (await serializeSessionCookie(sid)).split(';')[0]!

    let response = await router.fetch(`${BASE}${routes.settings.index.href()}`, {
      headers: { Cookie: cookie },
      redirect: 'manual',
    })

    assert.equal(response.status, 302, 'should redirect to login when tv is wrong')
    let location = response.headers.get('Location')
    assert.ok(location?.startsWith(routes.auth.login.index.href()), 'should redirect to login')
  })
})
