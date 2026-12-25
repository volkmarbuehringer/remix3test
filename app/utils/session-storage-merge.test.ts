import * as assert from 'remix/assert'
import { createSession, type Session, type SessionStorage } from 'remix/session'
import { describe, it } from 'remix/test'

import { mergeSessionWrites, preserveSessionFlash } from './session-storage-merge.ts'
import { FLASH_UNTIL_READ_PREFIX } from './flash.ts'

type SessionData = Session['data']

const flashKeys = ['success', 'error'] as const

describe('mergeSessionWrites', () => {
  it('keeps values written by overlapping requests', async () => {
    let { storage, files } = createFakeStorage()
    let merged = mergeSessionWrites(storage, { flashKeys })
    let cookie = await seed(merged, (session) => session.set('pageSize', 25))

    let first = await merged.read(cookie)
    let second = await merged.read(cookie)
    first.set('theme', 'dark')
    second.set('pageSize', 50)

    await merged.save(first)
    await merged.save(second)

    assert.deepEqual(files.get(cookie)?.[0], { pageSize: 50, theme: 'dark' })
  })

  it("applies a deletion without dropping another request's key", async () => {
    let { storage, files } = createFakeStorage()
    let merged = mergeSessionWrites(storage, { flashKeys })
    let cookie = await seed(merged, (session) => {
      session.set('theme', 'dark')
      session.set('pageSize', 25)
    })

    let deleting = await merged.read(cookie)
    let adding = await merged.read(cookie)
    deleting.unset('theme')
    adding.set('pageSize', 50)

    await merged.save(deleting)
    await merged.save(adding)

    assert.deepEqual(files.get(cookie)?.[0], { pageSize: 50 })
  })

  it('does not clear a flash another request wrote meanwhile', async () => {
    let { storage, files } = createFakeStorage()
    let merged = mergeSessionWrites(storage, { flashKeys })
    let cookie = await seed(merged, (session) => session.flash('success', 'saved'))

    let reader = await merged.read(cookie)
    let writer = await merged.read(cookie)
    writer.flash('error', 'failed')

    await merged.save(writer)
    await merged.save(reader)

    assert.deepEqual(files.get(cookie)?.[1], { error: 'failed' })
  })

  it('clears a flash this request consumed', async () => {
    let { storage, files } = createFakeStorage()
    let merged = mergeSessionWrites(storage, { flashKeys })
    let cookie = await seed(merged, (session) => session.flash('success', 'saved'))

    let reader = await merged.read(cookie)
    await merged.save(reader)

    assert.deepEqual(files.get(cookie)?.[1], {})
  })

  it('preserves pending flash when the request marks it for preservation', async () => {
    let { storage, files } = createFakeStorage()
    let merged = mergeSessionWrites(storage, { flashKeys })
    let cookie = await seed(merged, (session) => session.flash('success', 'saved'))

    let prefetch = await merged.read(cookie)
    preserveSessionFlash(prefetch)
    await merged.save(prefetch)

    assert.deepEqual(files.get(cookie)?.[1], { success: 'saved' })
  })

  it('lets a newer concurrent flash win over preserved flash', async () => {
    let { storage, files } = createFakeStorage()
    let merged = mergeSessionWrites(storage, { flashKeys })
    let cookie = await seed(merged, (session) => session.flash('success', 'saved'))

    let prefetch = await merged.read(cookie)
    let writer = await merged.read(cookie)
    preserveSessionFlash(prefetch)
    writer.flash('success', 'newer')
    await merged.save(writer)
    await merged.save(prefetch)

    assert.deepEqual(files.get(cookie)?.[1], { success: 'newer' })
  })

  it('preserves pending flash while keeping a flash the marked request wrote', async () => {
    let { storage, files } = createFakeStorage()
    let merged = mergeSessionWrites(storage, { flashKeys })
    let cookie = await seed(merged, (session) => session.flash('success', 'saved'))

    let prefetch = await merged.read(cookie)
    preserveSessionFlash(prefetch)
    prefetch.flash('error', 'handler failure')
    await merged.save(prefetch)

    assert.deepEqual(files.get(cookie)?.[1], {
      success: 'saved',
      error: 'handler failure',
    })
  })

  it('preserves an addressed one-shot value across an unrelated save', async () => {
    let { storage, files } = createFakeStorage()
    let merged = mergeSessionWrites(storage, {
      flashKeys,
      consumePrefixes: [FLASH_UNTIL_READ_PREFIX],
    })
    let cookie = await seed(merged, (session) => session.set('base', true))
    let key = `${FLASH_UNTIL_READ_PREFIX}row:7`

    let writer = await merged.read(cookie)
    let sibling = await merged.read(cookie)
    writer.set(key, { message: 'kaputt' })
    sibling.set('pageSize', 50)

    await merged.save(writer)
    await merged.save(sibling)

    assert.deepEqual(files.get(cookie)?.[0], {
      base: true,
      pageSize: 50,
      [key]: { message: 'kaputt' },
    })
  })

  it('lets only the consumer clear an addressed value', async () => {
    let { storage, files } = createFakeStorage()
    let merged = mergeSessionWrites(storage, {
      flashKeys,
      consumePrefixes: [FLASH_UNTIL_READ_PREFIX],
    })
    let key = `${FLASH_UNTIL_READ_PREFIX}row:7`
    let cookie = await seed(merged, (session) => session.set(key, 'kaputt'))

    let reader = await merged.read(cookie)
    let sibling = await merged.read(cookie)
    sibling.set('pageSize', 50)
    await merged.save(sibling)
    assert.equal(files.get(cookie)?.[0]?.[key], 'kaputt', 'sibling save keeps the value')

    assert.equal(reader.get(key), 'kaputt')
    reader.unset(key)
    await merged.save(reader)
    assert.deepEqual(files.get(cookie)?.[0], { pageSize: 50 }, 'consumer clears the value')
  })

  it('does not let a stale consume erase a newer addressed value', async () => {
    let { storage, files } = createFakeStorage()
    let merged = mergeSessionWrites(storage, {
      flashKeys,
      consumePrefixes: [FLASH_UNTIL_READ_PREFIX],
    })
    let key = `${FLASH_UNTIL_READ_PREFIX}row:7`
    let cookie = await seed(merged, (session) => session.set(key, 'old'))

    let reader = await merged.read(cookie)
    let writer = await merged.read(cookie)
    writer.set(key, 'new')
    await merged.save(writer)

    reader.unset(key)
    await merged.save(reader)

    assert.equal(files.get(cookie)?.[0]?.[key], 'new', 'newer addressed value survives')
  })

  it('ignores sessions it did not read', async () => {
    let { storage, files } = createFakeStorage()
    let merged = mergeSessionWrites(storage, { flashKeys })
    let direct = createSession()
    direct.set('pageSize', 10)

    let cookie = await merged.save(direct)

    assert.ok(cookie)
    assert.deepEqual(files.get(cookie)?.[0], { pageSize: 10 })
  })
})

async function seed(storage: SessionStorage, mutate: (session: Session) => void): Promise<string> {
  let session = await storage.read(null)
  mutate(session)
  let cookie = await storage.save(session)
  assert.ok(cookie)
  return cookie
}

function createFakeStorage(): { storage: SessionStorage; files: Map<string, SessionData> } {
  let files = new Map<string, SessionData>()

  return {
    files,
    storage: {
      async read(cookie) {
        let data = cookie ? files.get(cookie) : undefined
        return data ? createSession(cookie!, structuredClone(data)) : createSession()
      },
      async save(session) {
        if (session.deleteId) files.delete(session.deleteId)
        if (session.destroyed) {
          files.delete(session.id)
          return ''
        }
        if (!session.dirty) return null

        files.set(session.id, structuredClone(session.data))
        return session.id
      },
    },
  }
}
