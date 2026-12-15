import { describe, it } from 'remix/test'
import * as assert from 'remix/assert'

import { registerServerUpdateReload } from './server-update.ts'

type HotListener = (data: unknown) => void | Promise<void>
type ServerUpdateApp = Parameters<typeof registerServerUpdateReload>[0]

function fakeApp(calls: string[]): ServerUpdateApp {
  return {
    async ready() {
      calls.push('ready')
    },
    frames: {
      top: {
        async reload() {
          calls.push('reload')
          return new AbortController().signal
        },
      },
    },
  } as unknown as ServerUpdateApp
}

describe('registerServerUpdateReload', () => {
  it('waits for app readiness before reloading the top frame', async () => {
    let calls: string[] = []
    let listeners = new Map<string, HotListener>()

    registerServerUpdateReload(fakeApp(calls), {
      on(event, callback) {
        listeners.set(event, callback)
      },
    })

    let listener = listeners.get('server:update')
    assert.ok(listener, 'must subscribe to node-hmr server:update events')
    await listener(undefined)
    assert.deepEqual(calls, ['ready', 'reload'])
  })

  it('is a no-op without an HMR context', () => {
    assert.doesNotThrow(() => registerServerUpdateReload(fakeApp([]), undefined))
  })

  it('logs instead of rejecting when the reload fails', async (t) => {
    let logged: unknown[] = []
    t.mock.method(console, 'error', (...args: unknown[]) => {
      logged.push(args)
    })

    let listeners = new Map<string, HotListener>()
    let app = {
      async ready() {},
      frames: {
        top: {
          async reload() {
            throw new Error('reload failed')
          },
        },
      },
    } as unknown as ServerUpdateApp
    registerServerUpdateReload(app, {
      on(event, callback) {
        listeners.set(event, callback)
      },
    })

    let listener = listeners.get('server:update')
    assert.ok(listener)
    await listener(undefined)
    assert.equal(logged.length, 1, 'a failed HMR reload must be reported')
  })
})
