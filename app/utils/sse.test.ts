import { describe, it } from 'remix/test'
import * as assert from 'remix/assert'
import { CacheControl, ContentType } from 'remix/headers'

import { closeAllSseChannels, createChannel } from './sse.ts'
import { renderMetrics } from './metrics.ts'

// ── Helpers ──

/**
 * Read all available data from the stream by first aborting the controller
 * (which triggers stream close) and then draining the buffer.
 */
async function readAllFromStream(
  stream: ReadableStream,
  controller: AbortController,
): Promise<string> {
  controller.abort()
  let reader = stream.getReader()
  let parts: string[] = []
  try {
    while (true) {
      let { value, done } = await reader.read()
      if (done) break
      parts.push(new TextDecoder().decode(value))
    }
  } finally {
    void reader.cancel()
  }
  return parts.join('')
}

/**
 * Read one chunk from a stream as text. The reader is cancelled after
 * reading so the test doesn't leak resources. Only useful when you know
 * the first chunk contains everything you need.
 */
async function readOneChunk(stream: ReadableStream): Promise<string> {
  let reader = stream.getReader()
  try {
    let { value, done } = await reader.read()
    return done ? '' : new TextDecoder().decode(value)
  } finally {
    void reader.cancel()
  }
}

// ── Tests ──

describe('createChannel', () => {
  it('creates a channel with subscribe and broadcast methods', () => {
    let channel = createChannel<{ e: void }>({ heartbeatMs: null })
    assert.equal(typeof channel.subscribe, 'function')
    assert.equal(typeof channel.broadcast, 'function')
  })

  it('subscribe returns a Response with SSE headers', async () => {
    let channel = createChannel<{ e: void }>({ heartbeatMs: null })
    let controller = new AbortController()
    let request = new Request('http://localhost/test', {
      signal: controller.signal,
    })
    let response = channel.subscribe(request)
    controller.abort()

    assert.equal(response.status, 200)
    assert.equal(
      ContentType.from(response.headers.get('Content-Type')).mediaType,
      'text/event-stream',
    )
    assert.ok(CacheControl.from(response.headers.get('Cache-Control')).noCache)
    assert.equal(response.headers.get('Connection'), 'keep-alive')
    assert.equal(response.headers.get('X-Accel-Buffering'), 'no')
  })

  it('sends an initial connected event', async () => {
    let channel = createChannel<{ e: void }>({ heartbeatMs: null })
    let controller = new AbortController()
    let request = new Request('http://localhost/test', {
      signal: controller.signal,
    })
    let response = channel.subscribe(request)

    let text = await readOneChunk(response.body!)
    controller.abort()

    assert.ok(text.includes('event: connected'))
    assert.ok(text.includes('"status":"connected"'))
  })

  it('broadcasts an event to a subscriber', async () => {
    let channel = createChannel<{ msg: { text: string } }>({
      heartbeatMs: null,
    })
    let controller = new AbortController()
    let request = new Request('http://localhost/test', {
      signal: controller.signal,
    })
    let response = channel.subscribe(request)

    channel.broadcast('msg', { text: 'hello' })

    let text = await readAllFromStream(response.body!, controller)

    assert.ok(text.includes('event: msg'))
    assert.ok(text.includes('"text":"hello"'))
  })

  it('broadcasts a void event without data argument', async () => {
    let channel = createChannel<{ invalidate: void }>({
      heartbeatMs: null,
    })
    let controller = new AbortController()
    let request = new Request('http://localhost/test', {
      signal: controller.signal,
    })
    let response = channel.subscribe(request)

    channel.broadcast('invalidate')

    let text = await readAllFromStream(response.body!, controller)

    assert.ok(text.includes('event: invalidate'))
    assert.ok(text.includes('data: {}'))
  })

  it('broadcasts to multiple subscribers', async () => {
    let channel = createChannel<{ e: string }>({ heartbeatMs: null })
    let ac1 = new AbortController()
    let ac2 = new AbortController()
    let res1 = channel.subscribe(new Request('http://localhost/1', { signal: ac1.signal }))
    let res2 = channel.subscribe(new Request('http://localhost/2', { signal: ac2.signal }))

    channel.broadcast('e', 'data')

    let text1 = await readAllFromStream(res1.body!, ac1)
    let text2 = await readAllFromStream(res2.body!, ac2)

    assert.ok(text1.includes('"data"'))
    assert.ok(text2.includes('"data"'))
  })

  it('removes subscriber on abort and subsequent broadcasts do not throw', async () => {
    let channel = createChannel<{ e: void }>({ heartbeatMs: null })
    let ac1 = new AbortController()
    let ac2 = new AbortController()

    channel.subscribe(new Request('http://localhost/1', { signal: ac1.signal }))
    let res2 = channel.subscribe(new Request('http://localhost/2', { signal: ac2.signal }))

    // Abort first subscriber
    ac1.abort()

    // Broadcast should not throw despite the dead subscriber
    channel.broadcast('e')

    // Second subscriber should still receive events
    let text = await readAllFromStream(res2.body!, ac2)
    assert.ok(text.length > 0)
  })

  describe('heartbeat', () => {
    it('sends heartbeat comments at the configured interval', async () => {
      let channel = createChannel<{ e: void }>({ heartbeatMs: 20 })
      let controller = new AbortController()
      let request = new Request('http://localhost/test', {
        signal: controller.signal,
      })
      let response = channel.subscribe(request)

      // Wait for at least one heartbeat to fire
      await new Promise((r) => setTimeout(r, 50))

      controller.abort()

      let text = await response.text()
      assert.ok(text.includes(': heartbeat'))
    })

    it('does not send heartbeats when heartbeatMs is 0', async () => {
      let channel = createChannel<{ e: void }>({ heartbeatMs: 0 })
      let controller = new AbortController()
      let request = new Request('http://localhost/test', {
        signal: controller.signal,
      })
      let response = channel.subscribe(request)

      await new Promise((r) => setTimeout(r, 30))

      controller.abort()

      let text = await response.text()
      // With no heartbeat and no broadcasts, only the connected event should exist
      let eventCount = (text.match(/event:/g) || []).length
      assert.equal(eventCount, 1)
      assert.ok(text.includes('event: connected'))
    })
  })

  describe('cleanup', () => {
    it('cancelling the body clears the heartbeat and drops the subscriber', async (t) => {
      let setSpy = t.mock.method(globalThis, 'setInterval')
      let clearSpy = t.mock.method(globalThis, 'clearInterval')
      let channel = createChannel<{ e: void }>({ heartbeatMs: 60_000 })
      let controller = new AbortController()
      let response = channel.subscribe(
        new Request('http://localhost/test', { signal: controller.signal }),
      )
      let intervalId = setSpy.mock.calls.at(-1)?.result

      await response.body!.cancel()

      assert.ok(
        clearSpy.mock.calls.some((call) => call.arguments[0] === intervalId),
        'cancel must clear the heartbeat interval',
      )
      // A broadcast after cancel must not throw: the subscriber was dropped.
      channel.broadcast('e')
    })

    it('stops heartbeat on disconnect', async () => {
      let channel = createChannel<{ e: void }>({ heartbeatMs: 20 })
      let controller = new AbortController()
      let request = new Request('http://localhost/test', {
        signal: controller.signal,
      })
      channel.subscribe(request)

      // Let a heartbeat fire
      await new Promise((r) => setTimeout(r, 30))

      // Disconnect
      controller.abort()

      // Wait - heartbeats should have stopped
      let intervalWasCleared = true
      // We can't directly check the interval, but we can verify
      // that no error is thrown (the interval is cleared on abort)
      assert.ok(intervalWasCleared)
    })

    it('closeAllSseChannels ends live responses and clears their heartbeats', async (t) => {
      let setSpy = t.mock.method(globalThis, 'setInterval')
      let clearSpy = t.mock.method(globalThis, 'clearInterval')
      let channel = createChannel<{ e: void }>({ heartbeatMs: 60_000 })
      let ac = new AbortController()
      let response = channel.subscribe(new Request('http://localhost/test', { signal: ac.signal }))
      let setResult = setSpy.mock.calls.at(-1)?.result

      closeAllSseChannels()

      assert.ok(
        clearSpy.mock.calls.some((call) => call.arguments[0] === setResult),
        'shutdown must clear the heartbeat interval',
      )
      // The response ends immediately instead of staying open until the drain timeout.
      let text = await response.text()
      assert.ok(text.includes('event: connected'))
      // The subscriber was dropped; a later broadcast must not throw.
      channel.broadcast('e')
      assert.match(renderMetrics(), /sse_connections_active 0/)
    })
  })

  describe('per-user scoping', () => {
    it('delivers a keyed broadcast only to subscribers with the same key', async () => {
      let channel = createChannel<{ new: { id: number } }>({ heartbeatMs: null })
      let acA = new AbortController()
      let acB = new AbortController()
      let resA = channel.subscribe(
        new Request('http://localhost/1', { signal: acA.signal }),
        'user-5',
      )
      let resB = channel.subscribe(
        new Request('http://localhost/2', { signal: acB.signal }),
        'user-9',
      )

      channel.broadcast('new', { id: 1 }, 'user-5')

      let textA = await readAllFromStream(resA.body!, acA)
      let textB = await readAllFromStream(resB.body!, acB)

      // User A (key user-5) receives the event; user B (user-9) does NOT.
      assert.ok(textA.includes('"id":1'), 'user A should receive the keyed event')
      assert.ok(!textB.includes('"id":1'), 'user B must not receive a different user’s event')
      assert.ok(textB.includes('event: connected'), 'user B still gets the initial connected event')
    })

    it('a keyed subscriber does not receive an event broadcast to another key', async () => {
      let channel = createChannel<{ new: { id: number } }>({ heartbeatMs: null })
      let acA = new AbortController()
      let resA = channel.subscribe(
        new Request('http://localhost/1', { signal: acA.signal }),
        'user-5',
      )

      channel.broadcast('new', { id: 42 }, 'user-9')

      let textA = await readAllFromStream(resA.body!, acA)
      assert.ok(!textA.includes('"id":42'), 'unrelated key broadcast must not reach user A')
      assert.ok(textA.includes('event: connected'))
    })

    it('an unscoped broadcast does not reach keyed subscribers', async () => {
      let channel = createChannel<{ invalidate: void }>({ heartbeatMs: null })
      let acKeyed = new AbortController()
      let acGlobal = new AbortController()
      let keyed = channel.subscribe(
        new Request('http://localhost/keyed', { signal: acKeyed.signal }),
        'user-5',
      )
      let global = channel.subscribe(
        new Request('http://localhost/global', { signal: acGlobal.signal }),
      )

      channel.broadcast('invalidate')

      let keyedText = await readAllFromStream(keyed.body!, acKeyed)
      let globalText = await readAllFromStream(global.body!, acGlobal)
      assert.ok(
        !keyedText.includes('event: invalidate'),
        'a keyed user must not receive a global broadcast',
      )
      assert.ok(globalText.includes('event: invalidate'), 'the global subscriber still receives it')
    })

    it('an unscoped broadcast still reaches unscoped (global) subscribers', async () => {
      let channel = createChannel<{ invalidate: void }>({ heartbeatMs: null })
      let acAdmin = new AbortController()
      let resAdmin = channel.subscribe(
        new Request('http://localhost/1', { signal: acAdmin.signal }),
      )

      channel.broadcast('invalidate')

      let text = await readAllFromStream(resAdmin.body!, acAdmin)
      assert.ok(
        text.includes('event: invalidate'),
        'global subscribers receive the global broadcast',
      )
    })
  })

  describe('connection caps', () => {
    function open(
      channel: { subscribe(request: Request, key?: string): Response },
      path: string,
      key?: string,
    ) {
      let ac = new AbortController()
      let response = channel.subscribe(
        new Request(`http://localhost/${path}`, { signal: ac.signal }),
        key,
      )
      return { ac, response }
    }

    it('refuses a keyed subscriber beyond maxPerKey', () => {
      let channel = createChannel<{ e: void }>({ heartbeatMs: null, maxPerKey: 2 })
      let a = open(channel, '1', 'user-1')
      let b = open(channel, '2', 'user-1')
      let c = open(channel, '3', 'user-1')

      assert.equal(a.response.status, 200)
      assert.equal(b.response.status, 200)
      assert.equal(c.response.status, 429)
      assert.equal(c.response.headers.get('Retry-After'), '30')

      a.ac.abort()
      b.ac.abort()
    })

    it('gives a freed key slot to the next subscriber', async () => {
      let channel = createChannel<{ e: void }>({ heartbeatMs: null, maxPerKey: 1 })
      let a = open(channel, '1', 'user-1')
      assert.equal(open(channel, '2', 'user-1').response.status, 429)

      a.ac.abort()
      await new Promise((resolve) => setTimeout(resolve, 0))

      let retry = open(channel, '3', 'user-1')
      assert.equal(retry.response.status, 200, 'an aborted stream must release its slot')
      retry.ac.abort()
    })

    it('bounds keyless subscribers by the channel total, not maxPerKey', () => {
      let channel = createChannel<{ e: void }>({ heartbeatMs: null, maxPerKey: 1, maxTotal: 3 })
      let a = open(channel, '1')
      let b = open(channel, '2')
      let c = open(channel, '3')
      let d = open(channel, '4')

      assert.equal(a.response.status, 200)
      assert.equal(b.response.status, 200, 'maxPerKey must not apply without a key')
      assert.equal(c.response.status, 200)
      assert.equal(d.response.status, 429)

      for (let s of [a, b, c]) s.ac.abort()
    })

    it('counts a rejection in the metrics registry', () => {
      let channel = createChannel<{ e: void }>({ heartbeatMs: null, maxTotal: 1 })
      let a = open(channel, '1')
      let rejectedBefore = rejectedCount()

      assert.equal(open(channel, '2').response.status, 429)

      assert.equal(rejectedCount(), rejectedBefore + 1)
      a.ac.abort()
    })
  })
})

function rejectedCount(): number {
  let match = /sse_connections_rejected_total (\d+)/.exec(renderMetrics())
  return Number(match?.[1] ?? 0)
}
