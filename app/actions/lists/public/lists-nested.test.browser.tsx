import { describe, it, beforeEach, afterEach } from 'remix/test'
import * as assert from 'remix/assert'
import { render } from 'remix/component/test'

import { ListsClient } from './lists-client.tsx'
import type { ListInitialState } from './lists-state.ts'

// Nested list snapshots: the container/title stay read-only, inner text items
// can toggle done, and another list can be inserted through the existing
// searchable target picker. The client half is driven with a stubbed fetch;
// server persistence is covered in controller/data tests.

type Call = {
  url: string
  method: string
  body: Record<string, unknown> | null
  headers: Record<string, string>
}

const originalFetch = window.fetch
let cleanup: (() => void) | null = null
let calls: Call[] = []
let currentItems: ListInitialState['items'] = []

function json(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

function nestedSnapshot(): ListInitialState['items'][number] {
  return {
    id: 'n1',
    label: 'Einkaufen',
    kind: 'list',
    items: [
      {
        id: 'c1',
        label: 'Milch',
        done: true,
        priority: 'high',
        due: '2026-01-05',
        tags: ['Haushalt'],
      },
      { id: 'c2', label: 'Brot' },
    ],
    updatedAt: 222,
  }
}

function stubFetch() {
  window.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    let url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    let method = init?.method ?? 'GET'
    let body =
      init?.body != null ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null
    let headers = (init?.headers ?? {}) as Record<string, string>
    calls.push({ url, method, body, headers })

    if (url.startsWith('/lists/targets')) {
      return json({
        data: [
          {
            id: 8,
            title: 'Einkaufen',
            description: '',
            count: 2,
            doneCount: 1,
            updated_at: 5,
          },
        ],
        hasMore: false,
        offset: 0,
      })
    }

    if (url === '/lists/7/insert-list' && method === 'POST') {
      currentItems = [...currentItems, nestedSnapshot()]
      return json({
        id: 7,
        title: 'Host',
        description: '',
        items: currentItems,
        updated_at: 999,
      })
    }

    if (url === '/lists/7' && method === 'PATCH') {
      if (Array.isArray(body?.items)) currentItems = body.items as ListInitialState['items']
      return json({
        id: 7,
        title: 'Host',
        description: '',
        items: currentItems,
        updated_at: 1000,
      })
    }

    return json({ id: 7, title: 'Host', description: '', items: currentItems, updated_at: 111 })
  }) as typeof window.fetch
}

function mount(items: ListInitialState['items']) {
  currentItems = items.map((item) => ({ ...item }))
  calls = []
  let result = render(
    <ListsClient
      initialState={{
        id: 7,
        title: 'Host',
        description: '',
        items,
        updated_at: 111,
      }}
    />,
  )
  cleanup = result.cleanup
  return result
}

async function waitFor(predicate: () => boolean, timeout = 3000): Promise<boolean> {
  let deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (predicate()) return true
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  return predicate()
}

function rowIds(container: HTMLElement): string[] {
  return [...container.querySelectorAll('[data-item-id]')].map(
    (element) => element.getAttribute('data-item-id') ?? '',
  )
}

beforeEach(() => {
  stubFetch()
})

afterEach(() => {
  window.fetch = originalFetch
  cleanup?.()
  cleanup = null
})

describe('nested list snapshots', () => {
  it('renders a nested list read-only except for marking inner items done', async () => {
    let result = mount([{ id: 'a', label: 'Alpha' }, nestedSnapshot()])
    let container = result.container as HTMLElement
    assert.ok(await waitFor(() => container.querySelector('[data-item-kind="list"]') !== null))

    let row = container.querySelector<HTMLElement>('[data-item-id="n1"]')
    assert.ok(row, 'the nested element uses the normal row shell')
    let nested = row!.querySelector<HTMLElement>('[data-nested-list]')
    assert.ok(nested, 'the nested list block renders')
    assert.ok(nested!.textContent?.includes('Milch'))
    assert.ok(nested!.textContent?.includes('Brot'))
    assert.equal(nested!.querySelectorAll('button').length, 0, 'inner rows have no actions')
    assert.equal(nested!.querySelectorAll('[data-item-id]').length, 0)

    let firstCheckbox = nested!.querySelector<HTMLInputElement>(
      '[data-nested-item="c1"] input[type="checkbox"]',
    )
    assert.ok(firstCheckbox, 'inner done state renders as a checkbox')
    assert.equal(firstCheckbox!.disabled, false, 'inner checkbox can be toggled')
    assert.equal(firstCheckbox!.checked, true)

    // Mark Milch as open again; the snapshot and the host list autosave.
    await result.act(() => firstCheckbox!.click())
    assert.ok(
      await waitFor(() =>
        calls.some((call) => {
          if (call.url !== '/lists/7' || call.method !== 'PATCH') return false
          let saved = call.body?.items as
            | Array<{ id: string; items?: Array<{ done?: boolean }> }>
            | undefined
          return saved?.some((item) => item.id === 'n1' && item.items?.[0]?.done === false) ?? false
        }),
      ),
      'toggling a nested item schedules a host PATCH',
    )
    let firstSave = calls.find((call) => call.url === '/lists/7' && call.method === 'PATCH')!
    let savedItems = firstSave.body?.items as Array<{
      id: string
      items?: Array<{ id: string; done?: boolean }>
    }>
    assert.equal(savedItems[1]!.items![0]!.done, false, 'nested done change is sent')
    let firstCheckboxAfter = container.querySelector<HTMLInputElement>(
      '[data-item-id="n1"] [data-nested-item="c1"] input[type="checkbox"]',
    )
    assert.equal(firstCheckboxAfter!.checked, false)

    // Mark Brot as done: the nested progress meta updates too.
    let secondCheckbox = container.querySelector<HTMLInputElement>(
      '[data-item-id="n1"] [data-nested-item="c2"] input[type="checkbox"]',
    )
    assert.ok(secondCheckbox)
    await result.act(() => secondCheckbox!.click())
    assert.ok(
      await waitFor(
        () =>
          calls.filter((call) => call.url === '/lists/7' && call.method === 'PATCH').length >= 2,
      ),
      'second nested toggle saves as well',
    )
    let saves = calls.filter((call) => call.url === '/lists/7' && call.method === 'PATCH')
    let secondSaved = saves.at(-1)!.body?.items as Array<{
      items?: Array<{ id: string; done?: boolean }>
    }>
    assert.equal(secondSaved[1]!.items![1]!.done, true)
    assert.ok(
      await waitFor(
        () =>
          container.querySelector('[data-item-id="n1"]')?.textContent?.includes('1 erledigt') ??
          false,
      ),
      'the nested header reflects its done items',
    )
    assert.equal(
      container.querySelector<HTMLInputElement>(
        '[data-item-id="n1"] [data-nested-item="c2"] input[type="checkbox"]',
      )!.checked,
      true,
    )
    row = container.querySelector<HTMLElement>('[data-item-id="n1"]')
    nested = row!.querySelector<HTMLElement>('[data-nested-list]')

    assert.equal(row!.querySelector('[data-done-item]'), null, 'container has no done toggle')
    assert.equal(
      row!.querySelector('[data-row-action="edit"]'),
      null,
      'container hides the edit action',
    )
    assert.equal(row!.querySelector('textarea'), null)

    // Double-clicking nested content must not enter edit mode.
    let label = [...nested!.querySelectorAll('span')].find((span) =>
      span.textContent?.includes('Milch'),
    )
    assert.ok(label)
    await result.act(() =>
      label!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 })),
    )
    assert.equal(row!.querySelector('textarea'), null, 'nested label cannot be edited')

    // Parent-level counters treat the snapshot as one open top-level element;
    // completed nested tasks do not leak into the parent's done count.
    assert.equal(
      container.querySelector('[data-status-filter="all"]')?.getAttribute('data-status-count'),
      '2',
    )
    assert.equal(
      container.querySelector('[data-status-filter="done"]')?.getAttribute('data-status-count'),
      '0',
    )

    // The row menu keeps parent-level actions but omits edit.
    let kebab = row!.querySelector<HTMLButtonElement>('[data-item-menu-button="n1"]')
    assert.ok(kebab)
    await result.act(() => kebab!.click())
    let menu = row!.querySelector<HTMLElement>('[data-item-menu="n1"]')
    assert.ok(menu)
    let labels = [...menu!.querySelectorAll('button')].map((button) => button.textContent?.trim())
    assert.ok(labels.includes('Löschen'))
    assert.ok(!labels.includes('Bearbeiten'), 'nested list snapshots are not editable')
  })

  it('inserts another list at the end and lets the element move afterwards', async () => {
    let result = mount([{ id: 'a', label: 'Alpha' }])
    let container = result.container as HTMLElement
    assert.ok(await waitFor(() => container.querySelector('[data-item-id="a"]') !== null))

    let insertButton = container.querySelector<HTMLButtonElement>('[data-insert-list-trigger]')
    assert.ok(insertButton, 'the editor offers "Liste einfügen"')
    assert.equal(insertButton!.disabled, false)
    await result.act(() => insertButton!.click())

    assert.ok(
      await waitFor(() => container.querySelector('[data-target-option="8"]') !== null),
      'the picker lists other lists',
    )
    let dialog = container.querySelector('[data-target-picker-dialog]')
    assert.ok(dialog?.textContent?.includes('Liste einfügen'))
    assert.ok(dialog?.textContent?.includes('als Kopie'))
    let option = container.querySelector<HTMLButtonElement>('[data-target-option="8"]')
    assert.ok(option?.textContent?.includes('Einkaufen'))

    await result.act(() => option!.click())
    assert.ok(
      await waitFor(() => calls.some((call) => call.url === '/lists/7/insert-list')),
      'the picker posts to the insert endpoint',
    )
    let insertCall = calls.find((call) => call.url === '/lists/7/insert-list')!
    assert.equal(insertCall.method, 'POST')
    assert.deepEqual(insertCall.body, { sourceId: 8 })
    assert.equal(insertCall.headers['If-Match'], '111', 'the host version rides in If-Match')

    assert.ok(
      await waitFor(() => container.querySelector('[data-item-kind="list"]') !== null),
      'the inserted list renders as a nested element',
    )
    assert.deepEqual(rowIds(container), ['a', 'n1'], 'the element is appended at the end')
    assert.ok(container.textContent?.includes('Milch'))
    assert.ok(
      await waitFor(() => container.textContent?.includes('eingefügt') ?? false),
      'the editor announces the insert',
    )

    // The appended element behaves like any other top-level row and can move.
    let moveUp = container.querySelector<HTMLButtonElement>(
      '[data-item-id="n1"] [data-row-action="up"]',
    )
    assert.ok(moveUp, 'the nested element exposes the row move action')
    await result.act(() => moveUp!.click())
    assert.ok(
      await waitFor(() => rowIds(container).join(',') === 'n1,a'),
      'the element can be moved after insertion',
    )
    assert.ok(
      await waitFor(() => calls.some((call) => call.url === '/lists/7' && call.method === 'PATCH')),
      'the moved order autosaves',
    )
    let patchCall = calls.find((call) => call.url === '/lists/7' && call.method === 'PATCH')!
    let savedItems = patchCall.body?.items as Array<{ id: string }>
    assert.deepEqual(
      savedItems.map((item) => item.id),
      ['n1', 'a'],
    )
  })
})
