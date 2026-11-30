import { describe, it } from 'remix/test'
import * as assert from 'remix/assert'

import { logEvent } from './log-event.ts'

describe('logEvent', () => {
  it('emits one JSON line with an explicit level and event', () => {
    let lines: string[] = []
    logEvent((message) => lines.push(message), 'error', 'admin.user_delete_email_failed', {
      error: 'smtp unavailable',
      user_id: 7,
    })

    assert.equal(lines.length, 1)
    assert.deepEqual(JSON.parse(lines[0]!), {
      error: 'smtp unavailable',
      user_id: 7,
      level: 'error',
      event: 'admin.user_delete_email_failed',
    })
  })

  it('does not let caller fields override level or event', () => {
    let lines: string[] = []
    logEvent((message) => lines.push(message), 'warn', 'auth.email_failed', {
      level: 'info',
      event: 'wrong.event',
    })

    let entry = JSON.parse(lines[0]!) as Record<string, unknown>
    assert.equal(entry.level, 'warn')
    assert.equal(entry.event, 'auth.email_failed')
  })

  it('is a no-op without a request logger', () => {
    assert.doesNotThrow(() => logEvent(undefined, 'error', 'no.logger'))
  })
})
