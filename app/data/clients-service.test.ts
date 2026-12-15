import { describe, it } from 'remix/test'
import * as assert from 'remix/assert'

import {
  createClient,
  deleteClient,
  getClient,
  listClients,
  updateClient,
} from './clients-service.ts'

const SAMPLE_CLIENT = {
  id: 1,
  name: 'Ada Lovelace',
  email: 'ada@example.com',
  role: 'Viewer',
  status: 'Active',
  registered: 1,
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

describe('clients-service request cancellation', () => {
  it('forwards the caller abort signal to fetch for every operation', async (t) => {
    let capturedSignals: Array<AbortSignal | undefined> = []
    let fetchMock = t.mock.method(globalThis, 'fetch')
    fetchMock.mock.mockImplementation(async (input, init) => {
      capturedSignals.push(init?.signal ?? undefined)
      let url = new URL(String(input))
      if (url.pathname === '/clients' && (init?.method ?? 'GET') === 'GET') {
        return jsonResponse({
          clients: [SAMPLE_CLIENT],
          pagination: { page: 1, page_size: 15, total: 1, total_pages: 1 },
        })
      }
      return jsonResponse(SAMPLE_CLIENT)
    })

    let operations: Array<{
      name: string
      run: (signal: AbortSignal) => Promise<unknown>
    }> = [
      {
        name: 'listClients',
        run: (signal) =>
          listClients({ page: 1, pageSize: 15, sort: 'id', order: 'asc' }, { signal }),
      },
      { name: 'getClient', run: (signal) => getClient(1, { signal }) },
      {
        name: 'createClient',
        run: (signal) =>
          createClient(
            {
              name: 'Ada Lovelace',
              email: 'ada@example.com',
              role: 'Viewer',
              status: 'Active',
              registered: 1,
            },
            { signal },
          ),
      },
      {
        name: 'updateClient',
        run: (signal) =>
          updateClient(
            1,
            {
              name: 'Ada Lovelace',
              email: 'ada@example.com',
              role: 'Viewer',
              status: 'Active',
              registered: 1,
            },
            { signal },
          ),
      },
      { name: 'deleteClient', run: (signal) => deleteClient(1, { signal }) },
    ]

    for (let operation of operations) {
      let controller = new AbortController()
      await operation.run(controller.signal)
      let signal = capturedSignals.at(-1)
      assert.ok(signal, `${operation.name} must pass an AbortSignal to fetch`)
      assert.equal(signal.aborted, false, `${operation.name} starts un-aborted`)
      controller.abort()
      assert.equal(
        signal.aborted,
        true,
        `${operation.name} must combine the caller signal with the timeout`,
      )
    }
  })

  it('rethrows the caller abort reason instead of wrapping it as a 502', async (t) => {
    let fetchMock = t.mock.method(globalThis, 'fetch')
    fetchMock.mock.mockImplementation(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          let signal = init?.signal
          if (!signal) {
            reject(new Error('expected a fetch signal'))
            return
          }
          signal.addEventListener('abort', () => reject(signal.reason), { once: true })
          // Keep a failing fast path so a missing signal forward fails the test
          // quickly instead of waiting for the real 5s service timeout.
          setTimeout(() => reject(new Error('fetch signal was not aborted')), 200)
        }),
    )

    let controller = new AbortController()
    let reason = new DOMException('client disconnected', 'AbortError')
    let pending = listClients(
      { page: 1, pageSize: 15, sort: 'id', order: 'asc' },
      { signal: controller.signal },
    )
    controller.abort(reason)

    let error = await pending.then(
      () => undefined,
      (caught: unknown) => caught,
    )
    assert.equal(error, reason)
  })
})
