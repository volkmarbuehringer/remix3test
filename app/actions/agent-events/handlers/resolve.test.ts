import { describe, it } from 'remix/test'
import * as assert from 'remix/assert'

import { db } from '../../../db.ts'
import type { BaseEvent } from '../event-bus.ts'
import { INTENTS } from '../intents.ts'
import { resolveHandler } from './resolve.ts'

describe('resolve handler cancellation', () => {
  it('stops between queries when the event bus signal aborts', async (t) => {
    let controller = new AbortController()
    let reason = new DOMException('stream cancelled', 'AbortError')
    let exec = t.mock.method(db, 'exec', async () => {
      controller.abort(reason)
      return { rows: [{ id: 42 }] } as never
    })
    let logged = t.mock.method(console, 'error')
    let events: BaseEvent[] = []
    let event: BaseEvent = {
      type: 'intent.classified',
      intent: INTENTS.CANCEL_USER,
      params: { targetQuery: '42' },
      adminUserId: 1,
      adminEmail: 'admin@newapp.com',
    }

    await resolveHandler.handle(event, (emitted) => events.push(emitted), controller.signal)

    assert.equal(exec.mock.callCount(), 1, 'the first lookup started')
    assert.deepEqual(events, [], 'no event is emitted after the signal aborts')
    assert.equal(logged.mock.callCount(), 0, 'cancellation is not logged as a database error')
  })
})
