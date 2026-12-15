import { describe, it } from 'remix/test'
import * as assert from 'remix/assert'
import type { RequestContext } from 'remix/router'
import { Logger } from 'remix/middleware/logger'

import { RequestId } from './request-id.ts'
import { requestLogger } from './root.ts'

function context(url: string): RequestContext {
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
    request: new Request(url),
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
})
