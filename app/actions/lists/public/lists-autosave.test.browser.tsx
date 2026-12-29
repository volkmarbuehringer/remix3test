import { describe, it, beforeEach, afterEach } from 'remix/test'
import * as assert from 'remix/assert'
import { render } from 'remix/component/test'

import { ListsClient } from './lists-client.tsx'
import type { ListInitialState } from './lists-state.ts'

// ListsClient autosave + undo against a loaded list. fetch is stubbed so the
// debounced PATCH is observable; the real round-trip and the frame reloadStart
// flush stay in the e2e suite. The pure transitions are in lists-state.test.ts.

const originalFetch = window.fetch
const realSetTimeout = window.setTimeout.bind(window)
let calls: Array<{ url: string; init: RequestInit }> = []
let deferredResponses: Array<() => void> = []
let cleanup: (() => void) | null = null
let removeCsrf: (() => void) | null = null

function installCsrf(token: string) {
  document.querySelectorAll('meta[name="csrf-token"]').forEach((meta) => meta.remove())
  let meta = document.createElement('meta')
  meta.name = 'csrf-token'
  meta.content = token
  document.head.appendChild(meta)
  removeCsrf = () => meta.remove()
}

function responseFor(init?: RequestInit): Response {
  let body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {}
  let state = {
    id: 7,
    title: typeof body.title === 'string' ? body.title : 'Alt',
    description: typeof body.description === 'string' ? body.description : 'D',
    items: Array.isArray(body.items) ? body.items : [],
    updated_at: 222,
  }
  return new Response(JSON.stringify(state), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

/**
 * `defer: true` leaves each response pending until `respondToNextFetch()`, so
 * the undo test can put the second mutation in flight deterministically instead
 * of racing a real 1.5s timer against suite load.
 */
function stubFetch(options: { defer?: boolean } = {}) {
  let defer = options.defer ?? false
  deferredResponses = []
  window.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} })
    if (!defer) return responseFor(init)
    return await new Promise<Response>((resolve) => {
      deferredResponses.push(() => resolve(responseFor(init)))
    })
  }) as typeof window.fetch
}

/**
 * Flush the fetch → response.json() → save continuation. `Response.json()`
 * reads the body through real browser tasks, so fake timers are not enough;
 * run a fixed number of real 0 ms tasks instead of waiting on a debounce clock.
 */
async function flushAsyncWork(result: ReturnType<typeof renderEditor>): Promise<void> {
  for (let turn = 0; turn < 10; turn++) {
    await result.act(() => new Promise<void>((resolve) => realSetTimeout(resolve, 0)))
  }
}

/**
 * Deleted rows stay in the DOM for the animateExit duration (160 ms), so row-id
 * assertions must wait for the keyed node to be removed instead of sampling
 * synchronously after the click.
 */
async function waitForRowExit(
  result: ReturnType<typeof renderEditor>,
  expected: string[],
): Promise<void> {
  let deadline = Date.now() + 2000
  while (Date.now() < deadline) {
    if (JSON.stringify(itemIdsOf(result.container)) === JSON.stringify(expected)) return
    await result.act(() => new Promise<void>((resolve) => realSetTimeout(resolve, 16)))
  }
  assert.deepEqual(itemIdsOf(result.container), expected, 'the exiting row should be removed')
}

async function respondToNextFetch(result: ReturnType<typeof renderEditor>): Promise<void> {
  let respond = deferredResponses.shift()
  assert.ok(respond, 'expected a deferred fetch response')
  respond()
  await flushAsyncWork(result)
}

function renderEditor(state: ListInitialState) {
  let result = render(<ListsClient initialState={state} />)
  cleanup = result.cleanup
  return result
}

function titleInputOf(container: HTMLElement): HTMLInputElement {
  return container.querySelector('#lists-title') as HTMLInputElement
}

function itemIdsOf(container: HTMLElement): Array<string | null> {
  return [...container.querySelectorAll('[data-item-id]')].map((el) =>
    el.getAttribute('data-item-id'),
  )
}

function buttonByText(container: HTMLElement, text: string): HTMLButtonElement | null {
  return (
    [...container.querySelectorAll('button')].find((button) =>
      button.textContent?.includes(text),
    ) ?? null
  )
}

/**
 * The list-level destructive actions now live in the portaled menu primitive.
 * Open the overflow first, then click the item by its visible text.
 */
async function clickMoreMenuItem(result: ReturnType<typeof renderEditor>, text: string) {
  let trigger = result.container.querySelector(
    '[data-lists-more-trigger]',
  ) as HTMLButtonElement | null
  assert.ok(trigger, 'the overflow menu trigger must render')
  await result.act(() => trigger!.click())
  assert.equal(trigger!.getAttribute('aria-expanded'), 'true', 'the overflow menu opens')

  let menu = document.querySelector<HTMLElement>('[data-lists-more-menu]')
  assert.ok(menu, 'the overflow menu must render')
  let item = [...menu!.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((candidate) =>
    candidate.textContent?.includes(text),
  )
  assert.ok(item, `the overflow menu must offer "${text}"`)
  await result.act(() => item!.click())
}

function typeTitle(input: HTMLInputElement, value: string) {
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

/** Answers only the reduced-motion query; restores the previous implementation. */
function stubReducedMotion(): () => void {
  let original = window.matchMedia
  window.matchMedia = ((query: string) => ({
    matches: query.includes('prefers-reduced-motion'),
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
  return () => {
    window.matchMedia = original
  }
}

beforeEach(() => {
  calls = []
  installCsrf('tok')
  stubFetch()
})

afterEach(() => {
  window.fetch = originalFetch
  removeCsrf?.()
  removeCsrf = null
  cleanup?.()
  cleanup = null
})

describe('ListsClient autosave', () => {
  it('autosaves a title edit only after the debounce window', async (t) => {
    let timers = t.useFakeTimers({ now: new Date('2026-11-11T12:00:00Z') })
    let result = renderEditor({
      id: 7,
      title: 'Alt',
      description: 'D',
      items: [{ id: 'i1', label: 'A' }],
      updated_at: 111,
    })

    typeTitle(titleInputOf(result.container), 'Neu')

    timers.advance(500)
    await flushAsyncWork(result)
    assert.equal(calls.length, 0, 'nothing is sent before the 1.5s debounce')

    timers.advance(1000)
    await flushAsyncWork(result)
    assert.equal(calls.length, 1, 'the edit should autosave')
    assert.equal(calls[0]!.url, '/lists/7')
    assert.equal(calls[0]!.init.method, 'PATCH')
    let headers = calls[0]!.init.headers as Record<string, string>
    assert.equal(headers['Content-Type'], 'application/json')
    assert.equal(headers['X-Csrf-Token'], 'tok')
    assert.equal(headers['If-Match'], '111')
    assert.equal(calls[0]!.init.body, JSON.stringify({ title: 'Neu' }))
  })

  it('clears a pending autosave when the editor unmounts', async (t) => {
    let timers = t.useFakeTimers({ now: new Date('2026-11-11T12:00:00Z') })
    let result = renderEditor({
      id: 7,
      title: 'Alt',
      description: 'D',
      items: [{ id: 'i1', label: 'A' }],
      updated_at: 111,
    })

    typeTitle(titleInputOf(result.container), 'Neu')
    result.cleanup()
    cleanup = null

    timers.advance(1800)
    assert.equal(calls.length, 0, 'a disposed editor must clear its autosave timer')
  })

  it('clears the pending force-overwrite save timer when the editor unmounts', async (t) => {
    let timers = t.useFakeTimers({ now: new Date('2026-11-11T12:00:00Z') })
    t.mock.method(window, 'fetch', (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} })
      if ((init?.method ?? 'GET') !== 'GET') {
        return new Response(
          JSON.stringify({
            id: 7,
            title: 'Server',
            description: 'D',
            items: [],
            updated_at: 333,
          }),
          { status: 409, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return responseFor(init)
    }) as typeof window.fetch)

    let result = renderEditor({
      id: 7,
      title: 'Alt',
      description: 'D',
      items: [],
      updated_at: 111,
    })
    typeTitle(titleInputOf(result.container), 'Neu')
    timers.advance(1500)
    await flushAsyncWork(result)
    assert.equal(calls.length, 1)

    let overwrite = buttonByText(result.container, 'Trotzdem speichern')
    assert.ok(overwrite, 'the conflict banner offers force overwrite')
    await result.act(() => overwrite!.click())
    result.cleanup()
    cleanup = null

    timers.advance(1)
    assert.equal(calls.length, 1, 'a disposed editor must clear its deferred overwrite save')
  })

  it('coalesces rapid edits into a single PATCH', async (t) => {
    let timers = t.useFakeTimers({ now: new Date('2026-11-11T12:00:00Z') })
    let result = renderEditor({
      id: 7,
      title: 'Alt',
      description: 'D',
      items: [],
      updated_at: 111,
    })
    let input = titleInputOf(result.container)

    typeTitle(input, 'N')
    typeTitle(input, 'Ne')
    typeTitle(input, 'Neu')

    timers.advance(1500)
    await flushAsyncWork(result)
    assert.equal(calls.length, 1, 'only the final value should be sent')
    timers.advance(300)
    await flushAsyncWork(result)
    assert.equal(calls.length, 1, 'only the final value should be sent')
    assert.equal(calls[0]!.init.body, JSON.stringify({ title: 'Neu' }))
  })

  it('does not save when the value is unchanged', async (t) => {
    let timers = t.useFakeTimers({ now: new Date('2026-11-11T12:00:00Z') })
    let result = renderEditor({
      id: 7,
      title: 'Alt',
      description: 'D',
      items: [],
      updated_at: 111,
    })

    typeTitle(titleInputOf(result.container), 'Alt')

    timers.advance(1800)
    await flushAsyncWork(result)
    assert.equal(calls.length, 0)
  })

  it('adds an item via Enter and autosaves it', async (t) => {
    let timers = t.useFakeTimers({ now: new Date('2026-11-11T12:00:00Z') })
    let result = renderEditor({
      id: 7,
      title: 'Alt',
      description: 'D',
      items: [],
      updated_at: 111,
    })

    let newItem = result.container.querySelector(
      'textarea[placeholder="Neues Element eingeben…"]',
    ) as HTMLTextAreaElement
    assert.ok(newItem, 'the new-item textarea should render')

    newItem.value = 'Neues Element'
    newItem.dispatchEvent(new Event('input', { bubbles: true }))
    await result.act(() => {
      newItem.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
      )
    })

    assert.equal(itemIdsOf(result.container).length, 1, 'Enter must add the item to the list')
    timers.advance(1500)
    await flushAsyncWork(result)
    assert.equal(calls.length, 1, 'the added item should autosave')
    let payload = JSON.parse(String(calls[0]!.init.body)) as {
      items: Array<{ id: string; label: string }>
    }
    assert.equal(payload.items.length, 1)
    assert.equal(payload.items[0]!.label, 'Neues Element')
  })

  it('deletes exactly the selected items and autosaves the survivors', async (t) => {
    let timers = t.useFakeTimers({ now: new Date('2026-11-11T12:00:00Z') })
    let result = renderEditor({
      id: 7,
      title: 'L',
      description: '',
      items: [
        { id: 'keep', label: 'Behalten' },
        { id: 'drop-a', label: 'Weg A' },
        { id: 'drop-b', label: 'Weg B' },
      ],
      updated_at: 111,
    })

    for (let id of ['drop-a', 'drop-b']) {
      let box = result.container.querySelector<HTMLInputElement>(`[data-select-item="${id}"]`)!
      await result.act(() => {
        box.checked = true
        box.dispatchEvent(new Event('change', { bubbles: true }))
      })
    }

    await clickMoreMenuItem(result, 'Auswahl löschen')

    await waitForRowExit(result, ['keep'])
    timers.advance(1500)
    await flushAsyncWork(result)
    assert.equal(calls.length, 1, 'the deletion should autosave')
    let payload = JSON.parse(String(calls[0]!.init.body)) as { items: Array<{ id: string }> }
    assert.deepEqual(
      payload.items.map((item) => item.id),
      ['keep'],
    )
  })
})

describe('ListsClient undo', () => {
  it('clears completed items, shows the undo chip, and restores them on undo', async () => {
    let result = renderEditor({
      id: 7,
      title: 'L',
      description: '',
      items: [
        { id: 'done', label: 'Erledigt', done: true },
        { id: 'open', label: 'Offen' },
      ],
      updated_at: 111,
    })

    await clickMoreMenuItem(result, 'Nur Erledigte löschen')

    await waitForRowExit(result, ['open'])
    assert.ok(result.container.textContent?.includes('Erledigte Elemente gelöscht.'))

    let undo = buttonByText(result.container, 'Rückgängig')
    assert.ok(undo, 'the undo chip should be offered')
    await result.act(() => undo!.click())

    assert.deepEqual(itemIdsOf(result.container), ['done', 'open'], 'undo restores the order')
    assert.equal(buttonByText(result.container, 'Rückgängig'), null, 'the chip dismisses')
  })

  it('autosaves the cleared selection and then the undone order', async (t) => {
    let timers = t.useFakeTimers({ now: new Date('2026-11-11T12:00:00Z') })
    stubFetch({ defer: true })

    let result = renderEditor({
      id: 7,
      title: 'L',
      description: '',
      items: [
        { id: 'done', label: 'Erledigt', done: true },
        { id: 'open', label: 'Offen' },
      ],
      updated_at: 111,
    })

    await clickMoreMenuItem(result, 'Nur Erledigte löschen')

    // Fire the 1.5s autosave but leave its PATCH pending.
    timers.advance(1500)
    await flushAsyncWork(result)
    assert.equal(calls.length, 1, 'the clear should autosave')
    assert.equal(
      JSON.parse(String(calls[0]!.init.body))
        .items.map((item: { id: string }) => item.id)
        .join(','),
      'open',
    )

    // Undo while the clear PATCH is still in flight: the slowest legitimate
    // path, where saveNow serializes the second save and the save's drift
    // branch re-arms the debounce. Nothing here waits on a wall clock.
    await result.act(() => buttonByText(result.container, 'Rückgängig')!.click())
    await respondToNextFetch(result)

    timers.advance(1500)
    await flushAsyncWork(result)
    assert.equal(calls.length, 2, 'undo is itself a mutation')
    assert.equal(
      JSON.parse(String(calls[1]!.init.body))
        .items.map((item: { id: string }) => item.id)
        .join(','),
      'done,open',
    )

    // Settle the second PATCH and prove no third autosave was armed.
    await respondToNextFetch(result)
    timers.advance(5000)
    await flushAsyncWork(result)
    assert.equal(calls.length, 2)
  })
})

describe('row presence animation', () => {
  it('animates a client-added row on insertion', async () => {
    let result = renderEditor({
      id: 7,
      title: 'L',
      description: '',
      items: [],
      updated_at: 111,
    })

    let newItem = result.container.querySelector(
      'textarea[placeholder="Neues Element eingeben…"]',
    ) as HTMLTextAreaElement
    assert.ok(newItem, 'the new-item textarea should render')
    newItem.value = 'Neu'
    newItem.dispatchEvent(new Event('input', { bubbles: true }))
    await result.act(() => {
      newItem.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
      )
    })

    let row = result.container.querySelector<HTMLElement>('[data-item-id]')
    assert.ok(row, 'the new row should render')
    assert.ok(
      row.getAnimations().length > 0,
      'a client-added row should start its entrance animation',
    )
  })

  it('reads reduced motion at insertion, not when the entry module loads', async () => {
    // The preference is stubbed only after the entry module (and its animation
    // configs) have loaded, so a module-scope read would still animate.
    let restore = stubReducedMotion()
    try {
      let result = renderEditor({
        id: 7,
        title: 'L',
        description: '',
        items: [],
        updated_at: 111,
      })

      let newItem = result.container.querySelector(
        'textarea[placeholder="Neues Element eingeben…"]',
      ) as HTMLTextAreaElement
      assert.ok(newItem, 'the new-item textarea should render')
      newItem.value = 'Neu'
      newItem.dispatchEvent(new Event('input', { bubbles: true }))
      await result.act(() => {
        newItem.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
        )
      })

      let row = result.container.querySelector<HTMLElement>('[data-item-id]')
      assert.ok(row, 'the new row should render')
      assert.equal(
        row.getAnimations().length,
        0,
        'a reduced-motion preference at insertion must skip the entrance',
      )
    } finally {
      restore()
    }
  })

  it('does not animate rows present at mount', () => {
    let result = renderEditor({
      id: 7,
      title: 'L',
      description: '',
      items: [
        { id: 'a', label: 'A' },
        { id: 'b', label: 'B' },
      ],
      updated_at: 111,
    })

    let rows = [...result.container.querySelectorAll<HTMLElement>('[data-item-id]')]
    assert.equal(rows.length, 2)
    for (let row of rows) {
      assert.equal(
        row.getAnimations().length,
        0,
        'hydrated/frame-loaded rows must not flash in on mount',
      )
    }
  })
})
