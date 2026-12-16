import { describe, it } from 'remix/test'
import * as assert from 'remix/assert'
import type { RequestContext } from 'remix/router'

import { simulateLatency } from './simulate-latency.ts'

const BASE = 'http://localhost'

function createContext(
  path = '/admin',
  init: { method?: string; headers?: Record<string, string>; signal?: AbortSignal } = {},
): RequestContext {
  let url = `${BASE}${path}`
  return {
    request: new Request(url, {
      ...(init.method !== undefined ? { method: init.method } : {}),
      ...(init.headers !== undefined ? { headers: init.headers } : {}),
      ...(init.signal !== undefined ? { signal: init.signal } : {}),
    }),
    url: new URL(url),
  } as unknown as RequestContext
}

function next(response = new Response('ok')): () => Promise<Response> {
  return async () => response
}

function frameHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return { 'X-Remix-Frame': 'true', ...extra }
}

describe('simulateLatency middleware', () => {
  it('is inert unless explicitly enabled', async () => {
    let waits: number[] = []
    let calls = 0
    let mw = simulateLatency({
      enabled: false,
      wait: async (ms) => {
        waits.push(ms)
      },
    })

    let response = await mw(createContext('/admin', { headers: frameHeaders() }), async () => {
      calls++
      return new Response('ok')
    })

    assert.equal(response.status, 200)
    assert.equal(calls, 1)
    assert.deepEqual(waits, [])
  })

  it('ignores document requests and non-frame traffic', async () => {
    let waits: number[] = []
    let mw = simulateLatency({
      enabled: true,
      wait: async (ms) => {
        waits.push(ms)
      },
    })

    assert.equal((await mw(createContext('/admin'), next())).status, 200)
    assert.equal(
      (await mw(createContext('/admin', { headers: { Accept: 'text/html' } }), next())).status,
      200,
    )
    assert.deepEqual(waits, [])
  })

  it('bypasses assets, uploads, and SSE streams even with frame headers', async () => {
    let waits: number[] = []
    let mw = simulateLatency({
      enabled: true,
      wait: async (ms) => {
        waits.push(ms)
      },
    })

    await mw(createContext('/assets/app.js', { headers: frameHeaders() }), next())
    await mw(createContext('/uploads/file.png', { headers: frameHeaders() }), next())
    await mw(
      createContext('/chat/events', {
        headers: frameHeaders({ Accept: 'text/event-stream' }),
      }),
      next(),
    )
    await mw(
      createContext('/chat/events', {
        headers: frameHeaders({ 'X-Sse-Request': '1' }),
      }),
      next(),
    )

    assert.deepEqual(waits, [])
  })

  it('delays frame GETs in the 100–300 ms range', async () => {
    let waits: number[] = []
    let mw = simulateLatency({
      enabled: true,
      random: () => 0,
      wait: async (ms) => {
        waits.push(ms)
      },
    })

    let response = await mw(createContext('/admin', { headers: frameHeaders() }), next())
    assert.equal(response.status, 200)
    assert.deepEqual(waits, [100])
  })

  it('fails roughly one in ten frame mutations without running the handler', async () => {
    let waits: number[] = []
    let calls = 0
    let responses = [0.5, 0.05]
    let mw = simulateLatency({
      enabled: true,
      random: () => responses.shift() ?? 0.5,
      wait: async (ms) => {
        waits.push(ms)
      },
    })

    let response = await mw(
      createContext('/admin/clients', {
        method: 'POST',
        headers: frameHeaders(),
      }),
      async () => {
        calls++
        return new Response('handled')
      },
    )

    assert.equal(response.status, 503)
    assert.equal(response.headers.get('Cache-Control'), 'no-store')
    assert.ok(response.headers.get('Content-Type')?.includes('text/plain'))
    assert.equal(calls, 0, 'a simulated failure must answer before the route runs')
    assert.deepEqual(waits, [500])
  })

  it('delays a successful frame mutation and then proceeds', async () => {
    let waits: number[] = []
    let calls = 0
    let responses = [0, 0.5]
    let mw = simulateLatency({
      enabled: true,
      random: () => responses.shift() ?? 0.5,
      wait: async (ms) => {
        waits.push(ms)
      },
    })

    let response = await mw(
      createContext('/admin/clients', {
        method: 'POST',
        headers: frameHeaders(),
      }),
      async () => {
        calls++
        return new Response('handled')
      },
    )

    assert.equal(response.status, 200)
    assert.equal(await response.text(), 'handled')
    assert.equal(calls, 1)
    assert.deepEqual(waits, [250])
  })

  it('stops waiting when the request aborts', async () => {
    let controller = new AbortController()
    controller.abort(new DOMException('cancelled', 'AbortError'))
    let calls = 0
    let mw = simulateLatency({ enabled: true })

    let rejected: unknown
    try {
      await mw(
        createContext('/admin', {
          headers: frameHeaders(),
          signal: controller.signal,
        }),
        async () => {
          calls++
          return new Response('ok')
        },
      )
    } catch (error) {
      rejected = error
    }

    assert.ok(rejected instanceof DOMException, 'an aborted frame request must reject')
    assert.equal(calls, 0, 'the handler must not start after cancellation')
  })
})
