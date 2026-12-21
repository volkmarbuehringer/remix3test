import * as assert from 'remix/assert'
import { afterEach, describe, it } from 'remix/test'

import { ListsTargetPickerController } from './lists-target-picker.ts'

let originalFetch: typeof window.fetch | undefined

afterEach(() => {
  if (originalFetch) {
    window.fetch = originalFetch
    originalFetch = undefined
  }
})

describe('ListsTargetPickerController cancellation', () => {
  it('clears a pending debounced target search when its component signal aborts', (t) => {
    let timers = t.useFakeTimers()
    let calls = 0
    originalFetch = window.fetch
    window.fetch = (async () => {
      calls++
      return new Response(JSON.stringify({ data: [], hasMore: false }), {
        headers: { 'Content-Type': 'application/json' },
      })
    }) as typeof window.fetch

    let component = new AbortController()
    let controller = new ListsTargetPickerController({
      getLoadedListId: () => 1,
      setError: () => {},
      copyItems: async () => {},
      moveItem: async () => {},
      moveItems: async () => {},
      insertList: async () => {},
      queueTask: () => {},
      update: () => {},
      signal: component.signal,
    })

    controller.setQuery('abc')
    component.abort()
    timers.advance(500)

    assert.equal(calls, 0, 'aborting the component must clear the debounce timer')
    controller.clear()
  })
})
