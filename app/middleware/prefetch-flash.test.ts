import * as assert from 'remix/assert'
import { createCookie } from 'remix/cookie'
import { createRouter, type RequestContext } from 'remix/router'
import { Session } from 'remix/session'
import { session } from 'remix/middleware/session'
import { createMemorySessionStorage } from 'remix/session-storage/memory'
import { describe, it } from 'remix/test'

import { FLASH_KEYS } from '../utils/flash.ts'
import { PREFETCH_FLASH_HEADER } from '../utils/prefetch-flash.ts'
import { mergeSessionWrites } from '../utils/session-storage-merge.ts'
import { preserveFlashOnPrefetch } from './prefetch-flash.ts'

const SECRET = 'prefetch-flash-test-secret'

function requestCookie(setCookie: string): string {
  let [pair] = setCookie.split(';', 1)
  return pair ?? setCookie
}

async function setupRouter() {
  let cookie = createCookie('session', { secrets: [SECRET], path: '/' })
  let storage = mergeSessionWrites(createMemorySessionStorage(), { flashKeys: FLASH_KEYS })
  let router = createRouter({
    middleware: [session(cookie, storage), preserveFlashOnPrefetch()],
  })

  router.post('/flash', (context) => {
    context.get(Session)!.flash('success', 'saved')
    return new Response('flashed')
  })

  router.get('/page/:name', (context) => {
    let current = context.get(Session)!
    return Response.json({
      name: context.params.name,
      success: current.get('success') ?? null,
    })
  })

  return { cookie, router, storage }
}

async function seedFlash(router: ReturnType<typeof createRouter>): Promise<string> {
  let response = await router.fetch('https://test.local/flash', { method: 'POST' })
  let setCookie = response.headers.get('Set-Cookie')
  assert.ok(setCookie, 'flashing should persist a session cookie')
  return requestCookie(setCookie)
}

describe('preserveFlashOnPrefetch middleware', () => {
  it('fails fast when session() did not run first', async () => {
    let context = {
      request: new Request('https://test.local/page', {
        headers: { 'X-Remix-Prefetch': 'true' },
      }),
      get: () => undefined,
    } as unknown as RequestContext

    await assert.rejects(async () => {
      await preserveFlashOnPrefetch()(context, async () => new Response('ok'))
    }, /Expected session\(\) middleware before preserveFlashOnPrefetch\(\)/)
  })

  it('preserves pending flash for the real navigation after a prefetch GET', async () => {
    let { cookie, router, storage } = await setupRouter()
    let cookieHeader = await seedFlash(router)

    let prefetch = await router.fetch('https://test.local/page/other', {
      headers: { Cookie: cookieHeader, 'X-Remix-Prefetch': 'true' },
    })
    assert.equal(prefetch.headers.get(PREFETCH_FLASH_HEADER), 'true')
    assert.deepEqual(await prefetch.json(), { name: 'other', success: 'saved' })

    // The prefetch response above was discarded by the client; the real
    // navigation must still see and consume the flash.
    let target = await router.fetch('https://test.local/page/target', {
      headers: { Cookie: cookieHeader },
    })
    assert.equal(target.headers.get(PREFETCH_FLASH_HEADER), null)
    assert.deepEqual(await target.json(), { name: 'target', success: 'saved' })

    let after = await router.fetch('https://test.local/page/after', {
      headers: { Cookie: cookieHeader },
    })
    assert.deepEqual(await after.json(), { name: 'after', success: null })

    let rawId = await cookie.parse(cookieHeader)
    assert.ok(rawId)
    let stored = await storage.read(rawId)
    assert.equal(stored.get('success'), undefined, 'the normal navigation still consumed it')
  })

  it('still consumes flash on an ordinary GET without the prefetch marker', async () => {
    let { router } = await setupRouter()
    let cookieHeader = await seedFlash(router)

    let target = await router.fetch('https://test.local/page/target', {
      headers: { Cookie: cookieHeader },
    })
    assert.equal(target.headers.get(PREFETCH_FLASH_HEADER), null)
    assert.deepEqual(await target.json(), { name: 'target', success: 'saved' })

    let after = await router.fetch('https://test.local/page/after', {
      headers: { Cookie: cookieHeader },
    })
    assert.deepEqual(await after.json(), { name: 'after', success: null })
  })

  it('does not mark a prefetch when no flash is pending', async () => {
    let { router } = await setupRouter()

    let prefetch = await router.fetch('https://test.local/page/other', {
      headers: { 'X-Remix-Prefetch': 'true' },
    })
    assert.equal(prefetch.headers.get(PREFETCH_FLASH_HEADER), null)
    assert.deepEqual(await prefetch.json(), { name: 'other', success: null })
  })

  it('ignores prefetch headers on non-GET requests', async () => {
    let { router } = await setupRouter()
    let cookieHeader = await seedFlash(router)

    let response = await router.fetch('https://test.local/page/other', {
      method: 'POST',
      headers: { Cookie: cookieHeader, 'X-Remix-Prefetch': 'true' },
    })
    assert.equal(response.status, 405, 'POST is not routed to the GET-only page')
    assert.equal(response.headers.get(PREFETCH_FLASH_HEADER), null)

    // A non-GET is not speculative and still consumes pending flash normally.
    let target = await router.fetch('https://test.local/page/target', {
      headers: { Cookie: cookieHeader },
    })
    assert.deepEqual(await target.json(), { name: 'target', success: null })
  })
})
