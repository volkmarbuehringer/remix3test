import { describe, it } from 'remix/test'
import * as assert from 'remix/assert'
import { createCookie } from 'remix/cookie'
import { SetCookie } from 'remix/headers'
import { createRouter } from 'remix/router'
import { Session, createSession } from 'remix/session'
import { session } from 'remix/middleware/session'
import { createMemorySessionStorage } from 'remix/session-storage/memory'

const TEST_SECRET = 'session-lifetime-test-secret'
const MAX_AGE_SECONDS = 60

function createLifetimeCookie(options?: { maxAge?: number; expires?: Date }) {
  return createCookie('session', {
    secrets: [TEST_SECRET],
    path: '/',
    ...options,
  })
}

function createLifetimeRouter(
  cookie: ReturnType<typeof createLifetimeCookie>,
  storage: ReturnType<typeof createMemorySessionStorage>,
) {
  let router = createRouter({ middleware: [session(cookie, storage)] })
  router.get('/', (context) => {
    let current = context.get(Session)
    if (context.url.searchParams.get('write') === '1') {
      current.set('count', Number(current.get('count') ?? 0) + 1)
    }
    return Response.json({ count: current.get('count') ?? null })
  })
  return router
}

async function seedCount(
  storage: ReturnType<typeof createMemorySessionStorage>,
  count: number,
): Promise<string> {
  let seeded = createSession()
  seeded.set('count', count)
  let id = await storage.save(seeded)
  assert.ok(id, 'memory storage should return a session id')
  return id
}

function envelope(id: string, expires: number): string {
  return JSON.stringify({ value: id, expires })
}

/** Turn a Set-Cookie header into the request Cookie header cookie.parse() expects. */
function toRequestCookie(setCookie: string): string {
  let parsed = SetCookie.from(setCookie)
  return `${parsed.name}=${parsed.value}`
}

describe('session cookie lifetime', () => {
  it('loads a valid signed envelope and does not reissue it on a read-only request', async () => {
    let storage = createMemorySessionStorage()
    let id = await seedCount(storage, 7)
    let cookie = createLifetimeCookie({ maxAge: MAX_AGE_SECONDS })
    let router = createLifetimeRouter(cookie, storage)
    let setCookie = await cookie.serialize(envelope(id, Date.now() + 60_000))

    let response = await router.fetch('https://remix.run/', {
      headers: { Cookie: toRequestCookie(setCookie) },
    })

    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { count: 7 })
    assert.equal(response.headers.get('Set-Cookie'), null, 'a clean read must not renew the cookie')
  })

  it('starts a fresh session when the signed envelope is expired', async () => {
    let storage = createMemorySessionStorage()
    let id = await seedCount(storage, 7)
    let cookie = createLifetimeCookie({ maxAge: MAX_AGE_SECONDS })
    let router = createLifetimeRouter(cookie, storage)
    let setCookie = await cookie.serialize(envelope(id, Date.now() - 1_000))

    let response = await router.fetch('https://remix.run/', {
      headers: { Cookie: toRequestCookie(setCookie) },
    })

    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { count: null })
  })

  it('starts a fresh session for a legacy signed cookie without expiration metadata', async () => {
    let storage = createMemorySessionStorage()
    let id = await seedCount(storage, 7)
    let cookie = createLifetimeCookie({ maxAge: MAX_AGE_SECONDS })
    let router = createLifetimeRouter(cookie, storage)
    let setCookie = await cookie.serialize(id)

    let response = await router.fetch('https://remix.run/', {
      headers: { Cookie: toRequestCookie(setCookie) },
    })

    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { count: null })
  })

  it('resets maxAge on a write while keeping the same session id', async () => {
    let storage = createMemorySessionStorage()
    let id = await seedCount(storage, 7)
    let cookie = createLifetimeCookie({ maxAge: MAX_AGE_SECONDS })
    let router = createLifetimeRouter(cookie, storage)
    let oldExpiry = Date.now() + 1_000
    let setCookie = await cookie.serialize(envelope(id, oldExpiry))

    let response = await router.fetch('https://remix.run/?write=1', {
      headers: { Cookie: toRequestCookie(setCookie) },
    })

    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { count: 8 })

    let responseSetCookie = response.headers.get('Set-Cookie')
    assert.ok(responseSetCookie, 'a dirty session must emit Set-Cookie')
    let signed = SetCookie.from(responseSetCookie)
    let decoded = await cookie.parse(`${signed.name}=${signed.value}`)
    assert.ok(decoded, 'the emitted cookie must verify')
    let next = JSON.parse(decoded) as { value: string; expires: number }
    assert.equal(next.value, id, 'a write must keep the session id')
    assert.ok(
      next.expires > oldExpiry + 30_000,
      'the new envelope must carry a refreshed maxAge deadline',
    )

    let followUp = await router.fetch('https://remix.run/', {
      headers: { Cookie: `${signed.name}=${signed.value}` },
    })
    assert.deepEqual(await followUp.json(), { count: 8 })
  })

  it('gives maxAge precedence over expires when writing the envelope', async () => {
    let storage = createMemorySessionStorage()
    let id = await seedCount(storage, 7)
    let cookie = createLifetimeCookie({
      maxAge: MAX_AGE_SECONDS,
      expires: new Date(Date.now() + 60 * 60_000),
    })
    let router = createLifetimeRouter(cookie, storage)
    let setCookie = await cookie.serialize(envelope(id, Date.now() + 120_000))

    let response = await router.fetch('https://remix.run/?write=1', {
      headers: { Cookie: toRequestCookie(setCookie) },
    })
    assert.equal(response.status, 200)

    let responseSetCookie = response.headers.get('Set-Cookie')
    assert.ok(responseSetCookie)
    let signed = SetCookie.from(responseSetCookie)
    let decoded = await cookie.parse(`${signed.name}=${signed.value}`)
    assert.ok(decoded)
    let next = JSON.parse(decoded) as { expires: number }
    let now = Date.now()
    assert.ok(next.expires > now + MAX_AGE_SECONDS * 1000 - 5_000)
    assert.ok(next.expires < now + MAX_AGE_SECONDS * 1000 + 5_000)
  })
})
