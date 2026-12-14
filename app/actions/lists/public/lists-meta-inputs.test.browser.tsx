import { describe, it, beforeEach, afterEach } from 'remix/test'
import * as assert from 'remix/assert'
import { render } from 'remix/component/test'

import { ListsClient } from './lists-client.tsx'
import type { ListInitialState } from './lists-state.ts'

// ---------------------------------------------------------------------------
// /lists per-member metadata editor (tags / due date) — browser guard.
//
// The date and tags fields live inside the inline row editor. They are
// UNCONTROLLED (`defaultValue`), like the label textarea. When they were
// controlled (`value=`) with setters that never re-render, the component
// runtime's controlled-reflection listener restored the DOM value toward the
// stale last-render value on every input/change — so a tag could not be typed
// and a picked date disappeared until some unrelated re-render happened to sync
// it (the "adding date or tags is very slow / never shows up" bug).
//
// This pins the correct behaviour: typed value survives without a re-render, and
// it reaches the debounced PATCH exactly as typed.
// ---------------------------------------------------------------------------

const originalFetch = window.fetch
let calls: Array<{ method: string; body: unknown }> = []
let cleanup: (() => void) | null = null
let removeCsrf: (() => void) | null = null

function stubFetch(echoItems: unknown) {
  window.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    let body = init?.body ? JSON.parse(String(init.body)) : {}
    calls.push({ method: String(init?.method ?? 'GET'), body })
    let items = Array.isArray(body.items) ? body.items : echoItems
    return new Response(
      JSON.stringify({ id: 7, title: 'x', description: '', items, updated_at: 222 }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )
  }) as typeof window.fetch
}

async function actFlush(result: ReturnType<typeof render>) {
  await result.act(() => {})
}

function editButtonFor(container: HTMLElement, index: number): HTMLButtonElement {
  let btns = [...container.querySelectorAll('button')].filter(
    (b) => b.getAttribute('aria-label') === 'Bearbeiten',
  )
  return btns[index] as HTMLButtonElement
}

function tagInput(container: HTMLElement): HTMLInputElement {
  return container.querySelector('input[aria-label="Tags"]') as HTMLInputElement
}

/** The autocomplete popup is portaled to document.body. */
function suggestionTexts(): string[] {
  return [...document.querySelectorAll<HTMLElement>('[role="option"]')].map(
    (option) => option.textContent ?? '',
  )
}

async function typeTags(result: ReturnType<typeof render>, input: HTMLInputElement, value: string) {
  input.value = value
  await result.act(() => input.dispatchEvent(new Event('input', { bubbles: true })))
}

async function pressTagKey(
  result: ReturnType<typeof render>,
  input: HTMLInputElement,
  key: string,
): Promise<KeyboardEvent> {
  let event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
  await result.act(() => input.dispatchEvent(event))
  return event
}

function saveButton(container: HTMLElement): HTMLButtonElement {
  return [...container.querySelectorAll('button')].find(
    (b) => b.getAttribute('aria-label') === 'Speichern',
  ) as HTMLButtonElement
}

async function settle(ms = 500) {
  await new Promise((resolve) => setTimeout(resolve, ms))
}

const state: ListInitialState = {
  id: 7,
  title: 'x',
  description: '',
  items: [
    { id: 'a', label: 'Alpha' },
    { id: 'b', label: 'Beta' },
  ],
  updated_at: 111,
}

beforeEach(() => {
  calls = []
  document.querySelectorAll('meta[name="csrf-token"]').forEach((m) => m.remove())
  let meta = document.createElement('meta')
  meta.name = 'csrf-token'
  meta.content = 'tok'
  document.head.appendChild(meta)
  removeCsrf = () => meta.remove()
  stubFetch(state.items)
})

afterEach(() => {
  window.fetch = originalFetch
  removeCsrf?.()
  removeCsrf = null
  cleanup?.()
  cleanup = null
  // The autocomplete listbox is portaled to document.body; a failed assertion
  // must not leak options into the next test.
  document.querySelectorAll('[role="listbox"]').forEach((node) => node.remove())
})

describe('lists metadata editor (date + tags + priority)', () => {
  it('keeps typed tags in the DOM without a re-render', async () => {
    let result = render(<ListsClient initialState={state} />)
    cleanup = result.cleanup
    await actFlush(result)

    await result.act(() => editButtonFor(result.container, 0).click())
    await actFlush(result)

    let tags = result.container.querySelector('input[aria-label="Tags"]') as HTMLInputElement
    assert.ok(tags, 'tags field should render when editing a member')

    // Type the way a user does — each keystroke dispatches `input` and only
    // updates the closure (`setEditTags`), never re-renders.
    for (let partial of ['w', 'wo', 'wor', 'work', 'work,', 'work,i', 'work,it']) {
      tags.value = partial
      await result.act(() => tags.dispatchEvent(new Event('input', { bubbles: true })))
    }
    // A microtask flush: a controlled input would have reverted by now.
    await actFlush(result)

    assert.equal(tags.value, 'work,it', 'typed tags must persist without a re-render')
  })

  it('keeps a picked date in the DOM without a re-render', async () => {
    let result = render(<ListsClient initialState={state} />)
    cleanup = result.cleanup
    await actFlush(result)

    await result.act(() => editButtonFor(result.container, 1).click())
    await actFlush(result)

    let due = result.container.querySelector('input[aria-label="Fällig am"]') as HTMLInputElement
    assert.ok(due, 'date field should render when editing a member')

    due.value = '2026-03-04'
    await result.act(() => due.dispatchEvent(new Event('change', { bubbles: true })))
    await actFlush(result)

    assert.equal(due.value, '2026-03-04', 'picked date must persist without a re-render')
  })

  it('sends the typed tags and date verbatim on commit', async () => {
    let result = render(<ListsClient initialState={state} />)
    cleanup = result.cleanup
    await actFlush(result)

    await result.act(() => editButtonFor(result.container, 0).click())
    await actFlush(result)

    let tags = result.container.querySelector('input[aria-label="Tags"]') as HTMLInputElement
    let due = result.container.querySelector('input[aria-label="Fällig am"]') as HTMLInputElement

    tags.value = 'urgent,home'
    await result.act(() => tags.dispatchEvent(new Event('input', { bubbles: true })))
    due.value = '2026-05-06'
    await result.act(() => due.dispatchEvent(new Event('change', { bubbles: true })))

    // Click the row's save (check) action.
    let save = [...result.container.querySelectorAll('button')].find(
      (b) => b.getAttribute('aria-label') === 'Speichern',
    ) as HTMLButtonElement
    await result.act(() => save.click())

    // Wait for the debounced PATCH to fire.
    let deadline = Date.now() + 8000
    while (calls.length === 0 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 25))
      await actFlush(result)
    }

    let patch = calls.find((c) => c.method === 'PATCH')
    assert.ok(patch, 'a commit must issue a PATCH')
    let sent = patch!.body as {
      items: Array<{ id: string; tags?: string[]; due?: string }>
    }
    let itemA = sent.items.find((i) => i.id === 'a')!
    assert.deepEqual(itemA.tags, ['urgent', 'home'], 'typed tags must reach the PATCH payload')
    assert.equal(itemA.due, '2026-05-06', 'picked date must reach the PATCH payload')
  })

  it('seeds the priority select and sends the changed priority', async () => {
    let stateWithPriority: ListInitialState = {
      ...state,
      items: [
        { id: 'a', label: 'Alpha', priority: 'high' },
        { id: 'b', label: 'Beta' },
      ],
    }
    let result = render(<ListsClient initialState={stateWithPriority} />)
    cleanup = result.cleanup
    await actFlush(result)

    await result.act(() => editButtonFor(result.container, 0).click())
    await actFlush(result)

    let priority = result.container.querySelector(
      'select[aria-label="Priorität"]',
    ) as HTMLSelectElement
    assert.ok(priority, 'priority field should render when editing a member')
    assert.equal(priority.value, 'high', 'defaultValue must seed the item priority')

    priority.value = 'low'
    await result.act(() => priority.dispatchEvent(new Event('change', { bubbles: true })))

    let save = [...result.container.querySelectorAll('button')].find(
      (b) => b.getAttribute('aria-label') === 'Speichern',
    ) as HTMLButtonElement
    await result.act(() => save.click())

    let deadline = Date.now() + 8000
    while (calls.length === 0 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 25))
      await actFlush(result)
    }

    let patch = calls.find((c) => c.method === 'PATCH')
    assert.ok(patch, 'a commit must issue a PATCH')
    let sent = patch!.body as { items: Array<{ id: string; priority?: string }> }
    assert.equal(
      sent.items.find((i) => i.id === 'a')?.priority,
      'low',
      'changed priority must reach the PATCH payload',
    )
  })

  it('suggests list tags for the current token and persists only on save', async () => {
    let tagged: ListInitialState = {
      ...state,
      items: [
        { id: 'a', label: 'Alpha', tags: ['work', 'home'] },
        { id: 'b', label: 'Beta', tags: ['Workshop'] },
        { id: 'c', label: 'Gamma' },
      ],
    }
    let result = render(<ListsClient initialState={tagged} />)
    cleanup = result.cleanup
    await actFlush(result)

    await result.act(() => editButtonFor(result.container, 2).click())
    await actFlush(result)

    let tags = tagInput(result.container)
    tags.focus()
    tags.click()
    await actFlush(result)

    await typeTags(result, tags, 'pre, wo')
    assert.deepEqual(
      suggestionTexts(),
      ['work', 'Workshop'],
      'suggestions come from any item tag and match case-insensitively',
    )

    let enter = await pressTagKey(result, tags, 'Enter')
    assert.ok(enter.defaultPrevented, 'selecting a suggestion must not submit/save')
    assert.equal(tags.value, 'pre, work, ', 'only the current token is replaced')

    // Continue with a second token to prove earlier tags stay intact.
    await typeTags(result, tags, `${tags.value}ho`)
    await pressTagKey(result, tags, 'Enter')
    assert.equal(tags.value, 'pre, work, home, ')

    // Selecting must not schedule the autosave PATCH; only Speichern does.
    await settle()
    await actFlush(result)
    assert.equal(calls.length, 0, 'selection alone must not persist')

    await result.act(() => saveButton(result.container).click())
    let deadline = Date.now() + 8000
    while (calls.length === 0 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 25))
      await actFlush(result)
    }

    let patch = calls.find((c) => c.method === 'PATCH')
    assert.ok(patch, 'saving the row must issue a PATCH')
    let sent = patch!.body as { items: Array<{ id: string; tags?: string[] }> }
    assert.deepEqual(
      sent.items.find((i) => i.id === 'c')?.tags,
      ['pre', 'work', 'home'],
      'the autocomplete result must feed editItemFields exactly like typed text',
    )
  })

  it('keeps free-form tags valid when no suggestion matches', async () => {
    let result = render(<ListsClient initialState={state} />)
    cleanup = result.cleanup
    await actFlush(result)

    await result.act(() => editButtonFor(result.container, 0).click())
    await actFlush(result)

    let tags = tagInput(result.container)
    await typeTags(result, tags, 'custom tag, second')
    assert.deepEqual(suggestionTexts(), [], 'unmatched free text shows no suggestions')

    await result.act(() => saveButton(result.container).click())
    let deadline = Date.now() + 8000
    while (calls.length === 0 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 25))
      await actFlush(result)
    }

    let patch = calls.find((c) => c.method === 'PATCH')
    assert.ok(patch, 'free text must still save')
    let sent = patch!.body as { items: Array<{ id: string; tags?: string[] }> }
    assert.deepEqual(
      sent.items.find((i) => i.id === 'a')?.tags,
      ['custom tag', 'second'],
      'free-form tags keep the comma-separated wire format',
    )
  })

  it('keeps typed text on Escape and does not save on plain Enter', async () => {
    let result = render(<ListsClient initialState={state} />)
    cleanup = result.cleanup
    await actFlush(result)

    await result.act(() => editButtonFor(result.container, 0).click())
    await actFlush(result)

    let tags = tagInput(result.container)
    tags.focus()
    tags.click()
    await actFlush(result)

    await typeTags(result, tags, 'pre, wo')
    await pressTagKey(result, tags, 'Escape')
    assert.equal(tags.value, 'pre, wo', 'Escape keeps the typed text')
    assert.equal(tags.getAttribute('aria-expanded'), 'false', 'Escape closes the popup')

    // One match + ArrowDown loops back to the input and clears the highlight.
    await typeTags(result, tags, 'pre, hom')
    await pressTagKey(result, tags, 'ArrowDown')
    let enter = await pressTagKey(result, tags, 'Enter')
    assert.ok(enter.defaultPrevented, 'plain Enter must be swallowed by the tag field')
    assert.equal(tags.value, 'pre, hom', 'Enter with no highlighted option keeps the text')
    assert.ok(tagInput(result.container), 'the row editor is still open')

    await settle()
    await actFlush(result)
    assert.equal(calls.length, 0, 'Enter must never save the row')
  })
})
