import * as assert from 'remix/assert'
import { createCookie } from 'remix/cookie'
import { SetCookie } from 'remix/headers'
import { createRouter, type RequestContext } from 'remix/router'
import { Session, createSession } from 'remix/session'
import { session } from 'remix/middleware/session'
import { createMemorySessionStorage } from 'remix/session-storage/memory'
import { describe, it } from 'remix/test'

import { FLASH_KEYS, FLASH_UNTIL_READ_PREFIX } from '../utils/flash.ts'
import { PREFETCH_FLASH_HEADER } from '../utils/prefetch-flash.ts'
import { mergeSessionWrites } from '../utils/session-storage-merge.ts'
import { flashUntilRead, FlashUntilRead, flashUntilReadContext } from './flash-until-read.ts'

function toRequestCookie(setCookie: string): string {
  let parsed = SetCookie.from(setCookie)
  return `${parsed.name}=${parsed.value}`
}

describe('FlashUntilRead', () => {
  it('stores and consumes a keyed message without touching other keys', () => {
    let store = createSession()
    let messages = new FlashUntilRead(store)

    messages.set('cartButtonError:7', { status: 503, message: 'Erneut versuchen.' })
    messages.set('cartButtonError:8', { status: 404, message: 'Nicht gefunden.' })

    assert.deepEqual(messages.get('cartButtonError:7'), {
      status: 503,
      message: 'Erneut versuchen.',
    })
    assert.equal(messages.get('cartButtonError:7'), undefined, 'the read consumes the message')
    assert.deepEqual(
      messages.get('cartButtonError:8'),
      { status: 404, message: 'Nicht gefunden.' },
      'another consumer still gets its message',
    )
    assert.equal(
      store.get(`${FLASH_UNTIL_READ_PREFIX}cartButtonError:8`),
      undefined,
      'the session holds no leftover addressed values',
    )
  })

  it('supports falsy non-undefined values and overwrites an older message', () => {
    let store = createSession()
    let messages = new FlashUntilRead(store)

    messages.set('zero', 0)
    messages.set('empty', '')
    messages.set('false', false)
    messages.set('replace', 'first')
    messages.set('replace', 'second')

    assert.equal(messages.get('zero'), 0)
    assert.equal(messages.get('empty'), '')
    assert.equal(messages.get('false'), false)
    assert.equal(messages.get('replace'), 'second')
    assert.equal(messages.get('missing'), undefined)
  })

  it('does not mark a clean session dirty when no message is waiting', () => {
    let store = createSession()
    let messages = new FlashUntilRead(store)

    assert.equal(store.dirty, false)
    assert.equal(messages.get('missing'), undefined)
    assert.equal(store.dirty, false, 'a missed lookup must not cause a session save')
  })
})

describe('flashUntilRead middleware', () => {
  it('exposes the helper on the request context', async () => {
    let store = createSession()
    let values = new Map<object, unknown>([[Session, store]])
    let propertyValue: unknown
    let context = {
      request: new Request('https://test.local/'),
      get: (key: object) => values.get(key),
      set(key: object, value: unknown, options?: { property?: string }) {
        values.set(key, value)
        if (options?.property === 'flashUntilRead') propertyValue = value
      },
    } as unknown as RequestContext

    let response = await flashUntilRead()(context, async () => {
      let messages = values.get(flashUntilReadContext) as FlashUntilRead
      assert.equal(messages, propertyValue)
      messages.set('row:1', 'kaputt')
      return new Response(String(messages.get('row:1')))
    })

    assert.equal(response.status, 200)
    assert.equal(await response.text(), 'kaputt')
    assert.ok(propertyValue instanceof FlashUntilRead)
  })

  it('fails fast when session() did not run first', async () => {
    let context = {
      get: () => undefined,
      set: () => {},
    } as unknown as RequestContext

    await assert.rejects(async () => {
      await flashUntilRead()(context, async () => new Response('ok'))
    }, /Expected session\(\) middleware before flashUntilRead\(\)/)
  })
})

describe('flashUntilRead with session merging', () => {
  let SECRET = 'flash-until-read-test-secret'

  async function setupRouter() {
    let cookie = createCookie('session', { secrets: [SECRET], path: '/' })
    let storage = mergeSessionWrites(createMemorySessionStorage(), {
      flashKeys: FLASH_KEYS,
      consumePrefixes: [FLASH_UNTIL_READ_PREFIX],
    })
    let router = createRouter({ middleware: [session(cookie, storage), flashUntilRead()] })

    router.get('/write', (context) => {
      context.flashUntilRead.set('target', { message: 'kaputt' })
      return new Response('written')
    })

    router.get('/frame/other', (context) => {
      context.get(Session)!.set('pageSize', 50)
      return new Response('other')
    })

    router.get('/frame/target', (context) => {
      let value = context.flashUntilRead.get('target')
      return Response.json({ value: value ?? null })
    })

    return { cookie, router, storage }
  }

  it('survives a sibling frame save and is consumed only by its target frame', async () => {
    let { cookie, router, storage } = await setupRouter()

    let writeResponse = await router.fetch('https://test.local/write')
    let setCookie = writeResponse.headers.get('Set-Cookie')
    assert.ok(setCookie, 'writing the addressed message should create a session cookie')
    let cookieHeader = toRequestCookie(setCookie)

    // An unrelated frame loads and saves page size without touching the key.
    let otherResponse = await router.fetch('https://test.local/frame/other', {
      headers: { Cookie: cookieHeader },
    })
    assert.equal(otherResponse.status, 200)

    // The targeted frame still finds (and consumes) its message.
    let targetResponse = await router.fetch('https://test.local/frame/target', {
      headers: { Cookie: cookieHeader },
    })
    assert.deepEqual(await targetResponse.json(), { value: { message: 'kaputt' } })

    let again = await router.fetch('https://test.local/frame/target', {
      headers: { Cookie: cookieHeader },
    })
    assert.deepEqual(await again.json(), { value: null }, 'the message is one-shot')

    let rawId = await cookie.parse(cookieHeader)
    let stored = await storage.read(rawId)
    assert.equal(stored.get(`${FLASH_UNTIL_READ_PREFIX}target`), undefined)
    assert.equal(stored.get('pageSize'), 50, 'the sibling frame value also survived')
  })

  it('preserves an addressed message across a speculative prefetch GET and discards that response', async () => {
    let cookie = createCookie('session', { secrets: [SECRET], path: '/' })
    let storage = mergeSessionWrites(createMemorySessionStorage(), {
      flashKeys: FLASH_KEYS,
      consumePrefixes: [FLASH_UNTIL_READ_PREFIX],
    })
    let router = createRouter({ middleware: [session(cookie, storage), flashUntilRead()] })

    router.get('/write', (context) => {
      context.flashUntilRead.set('undo', { message: 'kaputt' })
      return new Response('written')
    })
    router.get('/grid', (context) => {
      let value = context.flashUntilRead.get('undo')
      return Response.json({ value: value ?? null })
    })

    let writeResponse = await router.fetch('https://test.local/write')
    let setCookie = writeResponse.headers.get('Set-Cookie')
    assert.ok(setCookie)
    let cookieHeader = toRequestCookie(setCookie)

    // A prefetch of the consumer route renders the addressed message but must
    // not consume it or let the client cache the fragment.
    let prefetch = await router.fetch('https://test.local/grid', {
      headers: { Cookie: cookieHeader, 'X-Remix-Prefetch': 'true' },
    })
    assert.equal(prefetch.headers.get(PREFETCH_FLASH_HEADER), 'true')
    assert.deepEqual(await prefetch.json(), { value: { message: 'kaputt' } })
    let rawId = await cookie.parse(cookieHeader)
    assert.ok(rawId)
    let stored = await storage.read(rawId)
    assert.deepEqual(
      stored.get(`${FLASH_UNTIL_READ_PREFIX}undo`),
      { message: 'kaputt' },
      'the prefetch must leave the addressed message pending for the real navigation',
    )

    let target = await router.fetch('https://test.local/grid', {
      headers: { Cookie: cookieHeader },
    })
    assert.equal(target.headers.get(PREFETCH_FLASH_HEADER), null)
    assert.deepEqual(await target.json(), { value: { message: 'kaputt' } })

    let again = await router.fetch('https://test.local/grid', {
      headers: { Cookie: cookieHeader },
    })
    assert.deepEqual(await again.json(), { value: null }, 'the real navigation consumes it once')
  })

  it('keeps a newer addressed message when the old one is consumed concurrently', async () => {
    let storage = mergeSessionWrites(createMemorySessionStorage(), {
      flashKeys: FLASH_KEYS,
      consumePrefixes: [FLASH_UNTIL_READ_PREFIX],
    })

    let writer = createSession()
    writer.set(`${FLASH_UNTIL_READ_PREFIX}target`, 'old')
    let id = await storage.save(writer)
    assert.ok(id)

    // The reader took its snapshot while "old" was stored.
    let reader = await storage.read(id)
    assert.equal(reader.get(`${FLASH_UNTIL_READ_PREFIX}target`), 'old')

    // A writer stores a fresh message before the reader's stale save lands.
    let updater = await storage.read(id)
    updater.set(`${FLASH_UNTIL_READ_PREFIX}target`, 'new')
    await storage.save(updater)

    reader.unset(`${FLASH_UNTIL_READ_PREFIX}target`)
    await storage.save(reader)

    let latest = await storage.read(id)
    assert.equal(
      latest.get(`${FLASH_UNTIL_READ_PREFIX}target`),
      'new',
      'the clearing save must not erase the newer message',
    )
  })
})
