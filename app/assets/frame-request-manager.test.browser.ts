import { describe, it } from 'remix/test'
import * as assert from 'remix/assert'

import { createFrameRequestManager } from './frame-request-manager.browser.ts'

// ---------------------------------------------------------------------------
// Frame request coalescing
//
// The app's frame resolver calls this manager for every navigation. Two frames
// that navigate to the same URL and target at the same time must share one SSR
// request while each receives its own unconsumed response body. The tests drive
// real `ReadableStream` responses so the replay path is exercised, not a mock.
// ---------------------------------------------------------------------------

interface StubFetch {
  calls: Array<{ url: string; init: RequestInit }>
  fetch: (url: string, init: RequestInit) => Promise<Response>
  respond(index: number, body: string): Promise<void>
  close(index: number): Promise<void>
}

function stubFetch(countish = 1): StubFetch {
  let calls: Array<{ url: string; init: RequestInit }> = []
  let responses: Array<{ response: Response; writer: WritableStreamDefaultWriter<Uint8Array> }> = []

  for (let index = 0; index < countish; index++) {
    let { readable, writable } = new TransformStream<Uint8Array, Uint8Array>()
    responses.push({
      response: new Response(readable, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      }),
      writer: writable.getWriter(),
    })
  }

  return {
    calls,
    fetch: async (url, init) => {
      calls.push({ url, init })
      let entry = responses[calls.length - 1]
      if (!entry) throw new Error(`unexpected fetch #${calls.length}`)
      return entry.response
    },
    async respond(index, body) {
      await responses[index]!.writer.write(new TextEncoder().encode(body))
    },
    async close(index) {
      await responses[index]!.writer.close()
    },
  }
}

function target(name: string): HeadersInit {
  return { 'X-Remix-Target': name }
}

describe('frame request manager', () => {
  it('coalesces concurrent GETs for the same URL and target', async () => {
    let stub = stubFetch()
    let manager = createFrameRequestManager(new AbortController().signal, stub.fetch)

    let first = manager.fetch('/admin/lists', { method: 'GET', headers: target('admin-content') })
    let second = manager.fetch('/admin/lists', { method: 'GET', headers: target('admin-content') })

    assert.equal(stub.calls.length, 1, 'both callers must share one fetch')

    let [firstResponse, secondResponse] = await Promise.all([first, second])
    await stub.respond(0, '<div>lists</div>')
    await stub.close(0)

    assert.equal(await firstResponse.text(), '<div>lists</div>')
    assert.equal(await secondResponse.text(), '<div>lists</div>')
    assert.equal(stub.calls.length, 1, 'reading a response must not refetch')
  })

  it('does not coalesce different frame targets', async () => {
    let stub = stubFetch(2)
    let manager = createFrameRequestManager(new AbortController().signal, stub.fetch)

    let first = manager.fetch('/admin/lists', { method: 'GET', headers: target('admin-content') })
    let second = manager.fetch('/admin/lists', { method: 'GET', headers: target('admin-stats') })

    assert.equal(stub.calls.length, 2, 'a different target is a different request')

    await stub.respond(0, 'one')
    await stub.respond(1, 'two')
    await stub.close(0)
    await stub.close(1)

    assert.equal(await (await first).text(), 'one')
    assert.equal(await (await second).text(), 'two')
  })

  it('clears pending GETs when a mutation starts', async () => {
    let stub = stubFetch(3)
    let manager = createFrameRequestManager(new AbortController().signal, stub.fetch)

    let before = manager.fetch('/admin/lists', { method: 'GET', headers: target('admin-content') })
    let mutation = manager.fetch('/admin/lists', {
      method: 'POST',
      headers: target('admin-content'),
    })
    let after = manager.fetch('/admin/lists', { method: 'GET', headers: target('admin-content') })

    assert.equal(stub.calls.length, 3, 'the post-mutation GET must not join the old request')

    // The mutation response is not read by the manager (non-GETs bypass
    // coalescing), so its body must be drained before the stub writer can
    // finish. Start the read before writing, as a real caller would.
    let mutationText = (await mutation).text()
    await stub.respond(0, 'old')
    await stub.close(0)
    await stub.respond(1, 'mutation')
    await stub.close(1)
    await stub.respond(2, 'new')
    await stub.close(2)

    assert.equal(await (await before).text(), 'old')
    assert.equal(await mutationText, 'mutation')
    assert.equal(await (await after).text(), 'new')
  })

  it('keeps the shared fetch alive when one caller aborts', async () => {
    let stub = stubFetch()
    let manager = createFrameRequestManager(new AbortController().signal, stub.fetch)
    let aborted = new AbortController()

    let canceled = manager.fetch('/admin/lists', {
      method: 'GET',
      headers: target('admin-content'),
      signal: aborted.signal,
    })
    canceled.catch(() => {})

    let survivor = manager.fetch('/admin/lists', {
      method: 'GET',
      headers: target('admin-content'),
    })

    aborted.abort(new DOMException('gone', 'AbortError'))
    await stub.respond(0, '<div>still here</div>')
    await stub.close(0)

    assert.equal(await (await survivor).text(), '<div>still here</div>')
    assert.equal(stub.calls.length, 1, 'one canceled caller must not refetch for the survivor')
  })

  it('aborts the shared fetch when every caller aborts', async () => {
    let stub = stubFetch()
    let manager = createFrameRequestManager(new AbortController().signal, stub.fetch)
    let first = new AbortController()
    let second = new AbortController()

    let one = manager.fetch('/admin/lists', {
      method: 'GET',
      headers: target('admin-content'),
      signal: first.signal,
    })
    let two = manager.fetch('/admin/lists', {
      method: 'GET',
      headers: target('admin-content'),
      signal: second.signal,
    })
    one.catch(() => {})
    two.catch(() => {})

    first.abort(new DOMException('gone', 'AbortError'))
    second.abort(new DOMException('gone', 'AbortError'))
    await new Promise((resolve) => setTimeout(resolve, 0))

    assert.ok(stub.calls[0]!.init.signal?.aborted, 'the shared request signal must abort')
  })

  it('invalidate() starts a fresh request for the next caller', async () => {
    let stub = stubFetch(2)
    let manager = createFrameRequestManager(new AbortController().signal, stub.fetch)

    let first = manager.fetch('/admin/lists', { method: 'GET', headers: target('admin-content') })
    manager.invalidate()
    let second = manager.fetch('/admin/lists', { method: 'GET', headers: target('admin-content') })

    assert.equal(stub.calls.length, 2, 'an invalidated entry must not be reused')

    await stub.respond(0, 'one')
    await stub.respond(1, 'two')
    await stub.close(0)
    await stub.close(1)

    assert.equal(await (await first).text(), 'one')
    assert.equal(await (await second).text(), 'two')
  })
})
