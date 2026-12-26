import { describe, it } from 'remix/test'
import * as assert from 'remix/assert'
import type { RequestContext } from 'remix/router'
import { Logger } from 'remix/middleware/logger'

import { RequestId } from './request-id.ts'
import { requestLogger } from './root.ts'

function context(url: string, request: Request = new Request(url)): RequestContext {
  let log = console.log
  let values = new Map<object, unknown>([[RequestId, 'test-request-id']])
  return {
    get: (key: object) => (key === Logger ? log : values.get(key)),
    set(key: object, value: unknown, opts?: { property?: string }) {
      values.set(key, value)
      if (opts?.property === 'logger') {
        log = value as typeof console.log
      }
    },
    has: () => true,
    url: new URL(url),
    request,
  } as unknown as RequestContext
}

describe('requestLogger', () => {
  it('logs non-asset requests', async () => {
    let lines: string[] = []
    let origLog = console.log
    console.log = (msg: unknown) => {
      lines.push(String(msg))
    }

    let mw = requestLogger()
    await mw(context('https://test/admin/users'), async () => new Response('ok', { status: 200 }))

    console.log = origLog
    assert.equal(lines.length, 1)
    assert.ok(lines[0]!.includes('/admin/users'))
    let entry = JSON.parse(lines[0]!) as Record<string, unknown>
    assert.equal(entry.event, 'http.request')
    assert.equal(entry.method, 'GET')
    assert.equal(entry.path, '/admin/users')
    assert.equal(entry.status, 200)
  })

  it('skips logging for successful asset requests', async () => {
    let lines: string[] = []
    let origLog = console.log
    console.log = (msg: unknown) => {
      lines.push(String(msg))
    }

    let mw = requestLogger()
    await mw(
      context('https://test/assets/app/ui/main.js'),
      async () => new Response('ok', { status: 200 }),
    )

    console.log = origLog
    assert.equal(lines.length, 0)
  })

  it('preserves the level of a structured app log line', async () => {
    let lines: string[] = []
    let origLog = console.log
    console.log = (msg: unknown) => {
      lines.push(String(msg))
    }

    let mw = requestLogger()
    let ctx = context('https://test/admin/users')
    await mw(ctx, async () => new Response('ok', { status: 200 }))
    lines.length = 0

    ctx.get(Logger)!(JSON.stringify({ level: 'error', event: 'app.failure', error: 'boom' }))

    console.log = origLog
    assert.equal(lines.length, 1)
    let entry = JSON.parse(lines[0]!) as Record<string, unknown>
    assert.equal(entry.level, 'error', 'an error line must not be downgraded to info')
    assert.equal(entry.event, 'app.failure')
  })

  it('warns for failing asset requests', async () => {
    let logs: string[] = []
    let origLog = console.log
    console.log = (msg: unknown) => {
      logs.push(String(msg))
    }

    let mw = requestLogger()
    let ctx = context('https://test/assets/missing.js')
    await mw(ctx, async () => new Response('Not Found', { status: 404 }))

    console.log = origLog
    assert.equal(logs.length, 1)
    assert.ok(logs[0]!.includes('/assets/missing.js'))
    assert.ok(logs[0]!.includes('404'))
  })

  it('redacts credential tokens from request paths in the access log', async () => {
    let lines: string[] = []
    let origLog = console.log
    console.log = (msg: unknown) => {
      lines.push(String(msg))
    }

    try {
      let mw = requestLogger()
      await mw(
        context('https://test/auth/verify/secret-verify-token'),
        async () => new Response('ok'),
      )
      await mw(
        context('https://test/auth/forgotten/secret-reset-token'),
        async () => new Response('ok'),
      )
    } finally {
      console.log = origLog
    }

    assert.equal(lines.length, 2)
    assert.ok(!lines.join('\n').includes('secret-verify-token'))
    assert.ok(!lines.join('\n').includes('secret-reset-token'))
    let entries = lines.map((line) => JSON.parse(line) as Record<string, unknown>)
    assert.equal(entries[0]?.path, '/auth/verify/:token')
    assert.equal(entries[1]?.path, '/auth/forgotten/:token')
  })

  it('records a client abort as cancellation, not a 500 error', async () => {
    let lines: string[] = []
    let origLog = console.log
    console.log = (msg: unknown) => {
      lines.push(String(msg))
    }

    try {
      let controller = new AbortController()
      let request = new Request('https://test/slow', { signal: controller.signal })
      let mw = requestLogger()
      let pending = Promise.resolve(
        mw(
          context('https://test/slow', request),
          () =>
            new Promise<Response>((_resolve, reject) => {
              request.signal.addEventListener('abort', () => reject(request.signal.reason), {
                once: true,
              })
            }),
        ),
      )
      let outcome = pending.then(
        () => 'resolved',
        () => 'rejected',
      )
      controller.abort(new DOMException('client disconnected', 'AbortError'))
      assert.equal(await outcome, 'rejected')
    } finally {
      console.log = origLog
    }

    assert.equal(lines.length, 1, 'the access line is still emitted once')
    let entry = JSON.parse(lines[0]!) as Record<string, unknown>
    assert.equal(entry.status, 499, 'client cancellation is not a 500')
    assert.equal(entry.level, 'info')
    assert.equal(entry.aborted, true)
    assert.equal(entry.error, undefined, 'the abort reason is not reported as an error')
  })
})
