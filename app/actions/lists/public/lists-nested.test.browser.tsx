import { afterEach, describe, it, type TestContext } from 'remix/test'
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

function stubFetch(t: TestContext) {
  t.mock.method(window, 'fetch', (async (input: string | URL | Request, init?: RequestInit) => {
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
  }) as typeof window.fetch)
}

function mount(t: TestContext, items: ListInitialState['items']) {
  currentItems = items.map((item) => ({ ...item }))
  calls = []
  stubFetch(t)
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

async function waitFor(t: TestContext, predicate: () => boolean): Promise<true> {
  await t.waitFor(() => assert.ok(predicate()), { timeout: 3_000 })
  return true
}

function rowIds(container: HTMLElement): string[] {
  return [...container.querySelectorAll('[data-item-id]')].map(
    (element) => element.getAttribute('data-item-id') ?? '',
  )
}

afterEach(() => {
  cleanup?.()
  cleanup = null
})

describe('nested list snapshots', () => {
  it('renders a nested list read-only except for marking inner items done', async (t) => {
    let result = mount(t, [{ id: 'a', label: 'Alpha' }, nestedSnapshot()])
    let container = result.container as HTMLElement
    assert.ok(await waitFor(t, () => container.querySelector('[data-item-kind="list"]') !== null))

    let row = container.querySelector<HTMLElement>('[data-item-id="n1"]')
    assert.ok(row, 'the nested element uses the normal row shell')
    let nested = row!.querySelector<HTMLElement>('[data-nested-list]')
    assert.ok(nested, 'the nested list block renders')
    assert.ok(nested!.textContent?.includes('Milch'))
    assert.ok(nested!.textContent?.includes('Brot'))
    assert.equal(
      nested!.querySelectorAll('[data-nested-item-menu-button]').length,
      2,
      'each inner row exposes a ... menu',
    )
    assert.equal(
      nested!.querySelectorAll('[data-nested-row-action]').length,
      0,
      'inner menus start closed',
    )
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
      await waitFor(t, () =>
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
        t,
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
        t,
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
    assert.equal(row!.querySelector('[data-nested-edit-input]'), null)

    // Double-clicking a nested inner label opens its inline name editor.
    let label = [...nested!.querySelectorAll('span')].find((span) =>
      span.textContent?.includes('Milch'),
    )
    assert.ok(label)
    await result.act(() =>
      label!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 })),
    )
    let nestedInput = nested!.querySelector<HTMLTextAreaElement>(
      '[data-nested-item="c1"] [data-nested-edit-input]',
    )
    assert.ok(nestedInput, 'nested label opens the inline editor')
    assert.equal(nestedInput!.value, 'Milch')
    await result.act(() =>
      nested!.querySelector<HTMLButtonElement>('[data-nested-edit-action="cancel"]')!.click(),
    )
    assert.equal(
      nested!.querySelector('[data-nested-edit-input]'),
      null,
      'cancel closes the nested editor without changing the label',
    )
    assert.ok(nested!.textContent?.includes('Milch'))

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

  it('inserts another list at the end and lets the element move afterwards', async (t) => {
    let result = mount(t, [{ id: 'a', label: 'Alpha' }])
    let container = result.container as HTMLElement
    assert.ok(await waitFor(t, () => container.querySelector('[data-item-id="a"]') !== null))

    let insertButton = container.querySelector<HTMLButtonElement>('[data-insert-list-trigger]')
    assert.ok(insertButton, 'the editor offers "Liste einfügen"')
    assert.equal(insertButton!.disabled, false)
    await result.act(() => insertButton!.click())

    assert.ok(
      await waitFor(t, () => container.querySelector('[data-target-option="8"]') !== null),
      'the picker lists other lists',
    )
    let dialog = container.querySelector('[data-target-picker-dialog]')
    assert.ok(dialog?.textContent?.includes('Liste einfügen'))
    assert.ok(dialog?.textContent?.includes('als Kopie'))
    let option = container.querySelector<HTMLButtonElement>('[data-target-option="8"]')
    assert.ok(option?.textContent?.includes('Einkaufen'))

    await result.act(() => option!.click())
    assert.ok(
      await waitFor(t, () => calls.some((call) => call.url === '/lists/7/insert-list')),
      'the picker posts to the insert endpoint',
    )
    let insertCall = calls.find((call) => call.url === '/lists/7/insert-list')!
    assert.equal(insertCall.method, 'POST')
    assert.deepEqual(insertCall.body, { sourceId: 8 })
    assert.equal(insertCall.headers['If-Match'], '111', 'the host version rides in If-Match')

    assert.ok(
      await waitFor(t, () => container.querySelector('[data-item-kind="list"]') !== null),
      'the inserted list renders as a nested element',
    )
    assert.deepEqual(rowIds(container), ['a', 'n1'], 'the element is appended at the end')
    assert.ok(container.textContent?.includes('Milch'))
    assert.ok(
      await waitFor(t, () => container.textContent?.includes('eingefügt') ?? false),
      'the editor announces the insert',
    )

    // The appended element behaves like any other top-level row and can move.
    let moveUp = container.querySelector<HTMLButtonElement>(
      '[data-item-id="n1"] [data-row-action="up"]',
    )
    assert.ok(moveUp, 'the nested element exposes the row move action')
    await result.act(() => moveUp!.click())
    assert.ok(
      await waitFor(t, () => rowIds(container).join(',') === 'n1,a'),
      'the element can be moved after insertion',
    )
    assert.ok(
      await waitFor(t, () =>
        calls.some((call) => call.url === '/lists/7' && call.method === 'PATCH'),
      ),
      'the moved order autosaves',
    )
    let patchCall = calls.find((call) => call.url === '/lists/7' && call.method === 'PATCH')!
    let savedItems = patchCall.body?.items as Array<{ id: string }>
    assert.deepEqual(
      savedItems.map((item) => item.id),
      ['n1', 'a'],
    )
  })

  it('adds items through each nested list composer and autosaves', async (t) => {
    let result = mount(t, [
      { id: 'a', label: 'Alpha' },
      {
        id: 'n1',
        label: 'Einkaufen',
        kind: 'list',
        items: [
          { id: 'c1', label: 'Milch' },
          {
            id: 'n2',
            label: 'Tief',
            kind: 'list',
            items: [{ id: 'd1', label: 'Kaffee' }],
          },
        ],
      },
    ])
    let container = result.container as HTMLElement
    assert.ok(
      await waitFor(t, () => container.querySelector('[data-nested-new-item-input="n1"]') !== null),
    )

    let outerInput = container.querySelector<HTMLTextAreaElement>(
      '[data-nested-new-item-input="n1"]',
    )!
    outerInput.value = 'Brot'
    await result.act(() =>
      outerInput.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
      ),
    )
    assert.ok(
      await waitFor(
        t,
        () =>
          container
            .querySelector('[data-item-id="n1"] [data-nested-list]')
            ?.textContent?.includes('Brot') ?? false,
      ),
      'Enter appends the item to the nested list',
    )
    assert.equal(outerInput.value, '', 'the composer clears after adding')
    assert.ok(
      await waitFor(t, () => document.activeElement === outerInput),
      'focus stays in the composer for the next entry',
    )
    assert.ok(
      await waitFor(t, () =>
        calls.some((call) => {
          if (call.url !== '/lists/7' || call.method !== 'PATCH') return false
          let saved = call.body?.items as
            | Array<{ id: string; items?: Array<{ id: string; label: string }> }>
            | undefined
          return (
            saved?.[1]?.items?.some((child) => child.id !== 'c1' && child.label === 'Brot') ?? false
          )
        }),
      ),
      'the new nested item autosaves with a fresh id',
    )

    // The recursive nested list renders its own composer too.
    let innerInput = container.querySelector<HTMLTextAreaElement>(
      '[data-nested-new-item-input="n2"]',
    )!
    innerInput.value = 'Tee'
    await result.act(() =>
      container.querySelector<HTMLButtonElement>('[data-nested-add-item="n2"]')!.click(),
    )
    assert.ok(
      await waitFor(
        t,
        () =>
          container.querySelector('[data-nested-list-item="n2"]')?.textContent?.includes('Tee') ??
          false,
      ),
      'the nested child container composer appends into that child list',
    )
    assert.equal(innerInput.value, '', 'the child composer clears after adding')
    assert.ok(
      await waitFor(t, () => {
        let patches = calls.filter((call) => call.url === '/lists/7' && call.method === 'PATCH')
        let saved = patches.at(-1)?.body?.items as
          | Array<{ items?: Array<{ id: string; items?: Array<{ label: string }> }> }>
          | undefined
        return (
          saved?.[1]?.items?.some(
            (child) => child.id === 'n2' && child.items?.some((entry) => entry.label === 'Tee'),
          ) ?? false
        )
      }),
      'adding to the child list autosaves through the host list',
    )

    let row = container.querySelector<HTMLElement>('[data-item-id="n1"]')!
    await result.act(() => outerInput.focus())
    assert.ok(
      await waitFor(
        t,
        () => container.querySelector('[data-item-id="n1"]')?.getAttribute('draggable') === 'false',
      ),
      'focusing a nested composer releases the draggable host row',
    )
    await result.act(() => outerInput.blur())
    assert.ok(
      await waitFor(
        t,
        () => container.querySelector('[data-item-id="n1"]')?.getAttribute('draggable') === 'true',
      ),
      'blurring the nested composer restores the draggable host row',
    )
    assert.ok(row)
  })

  it('edits nested item names through the menu and double-click, then autosaves', async (t) => {
    let result = mount(t, [{ id: 'a', label: 'Alpha' }, nestedSnapshot()])
    let container = result.container as HTMLElement
    assert.ok(
      await waitFor(
        t,
        () => container.querySelector('[data-nested-item-menu-button="c1"]') !== null,
      ),
    )

    let c1Kebab = container.querySelector<HTMLButtonElement>('[data-nested-item-menu-button="c1"]')!
    assert.equal(
      container.querySelector('[data-item-id="n1"]')?.getAttribute('draggable'),
      'true',
      'the nested-list row is draggable outside edit mode',
    )
    await result.act(() => c1Kebab.click())
    let menu = container.querySelector<HTMLElement>('[data-nested-item-menu="c1"]')
    assert.ok(menu)
    let editAction = menu!.querySelector<HTMLButtonElement>('[data-nested-row-action="edit"]')
    assert.ok(editAction, 'the nested row menu offers Bearbeiten')
    await result.act(() => editAction!.click())
    let input = container.querySelector<HTMLTextAreaElement>(
      '[data-nested-item="c1"] [data-nested-edit-input]',
    )
    assert.ok(input, 'choosing Bearbeiten opens the inline editor')
    assert.equal(input!.value, 'Milch')
    assert.equal(
      container.querySelector('[data-item-id="n1"]')?.getAttribute('draggable'),
      'false',
      'the draggable ancestor releases the pointer gesture so mouse caret placement works',
    )
    assert.equal(
      container.querySelector('[data-nested-item-menu="c1"]'),
      null,
      'the row menu closes when editing starts',
    )

    input!.value = 'Hafermilch'
    await result.act(() => input!.dispatchEvent(new Event('input', { bubbles: true })))
    await result.act(() =>
      container
        .querySelector<HTMLButtonElement>(
          '[data-nested-item="c1"] [data-nested-edit-action="save"]',
        )!
        .click(),
    )
    assert.ok(
      await waitFor(
        t,
        () =>
          container.querySelector('[data-nested-item="c1"]')?.textContent?.includes('Hafermilch') ??
          false,
      ),
      'saving updates the nested label',
    )
    assert.equal(
      container.querySelector('[data-item-id="n1"]')?.getAttribute('draggable'),
      'true',
      'the row is draggable again after the nested editor closes',
    )
    assert.ok(
      await waitFor(t, () =>
        calls.some((call) => {
          if (call.url !== '/lists/7' || call.method !== 'PATCH') return false
          let saved = call.body?.items as
            | Array<{ id: string; items?: Array<{ id: string; label: string }> }>
            | undefined
          return (
            saved?.some(
              (item) =>
                item.id === 'n1' &&
                item.items?.some((child) => child.id === 'c1' && child.label === 'Hafermilch'),
            ) ?? false
          )
        }),
      ),
      'the renamed nested item autosaves',
    )

    // Double-clicking the other nested label opens the same editor.
    let brotLabel = [...container.querySelectorAll('[data-nested-item="c2"] span')].find(
      (span) => span.textContent?.trim() === 'Brot',
    )
    assert.ok(brotLabel)
    await result.act(() =>
      brotLabel!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 })),
    )
    let secondInput = container.querySelector<HTMLTextAreaElement>(
      '[data-nested-item="c2"] [data-nested-edit-input]',
    )
    assert.ok(secondInput)
    assert.equal(secondInput!.value, 'Brot')
    secondInput!.value = 'Roggenbrot'
    await result.act(() => secondInput!.dispatchEvent(new Event('input', { bubbles: true })))
    await result.act(() =>
      container
        .querySelector<HTMLButtonElement>(
          '[data-nested-item="c2"] [data-nested-edit-action="save"]',
        )!
        .click(),
    )
    assert.ok(
      await waitFor(
        t,
        () =>
          container.querySelector('[data-nested-item="c2"]')?.textContent?.includes('Roggenbrot') ??
          false,
      ),
      'double-click editing saves the nested label as well',
    )
    assert.ok(
      await waitFor(t, () => {
        let patches = calls.filter((call) => call.url === '/lists/7' && call.method === 'PATCH')
        let saved = patches.at(-1)?.body?.items as
          | Array<{ items?: Array<{ id: string; label: string }> }>
          | undefined
        return saved?.[1]?.items?.some((child) => child.label === 'Roggenbrot') ?? false
      }),
      'the second nested rename autosaves',
    )
  })

  it('dismisses a nested row menu on Escape and outside pointerdown', async (t) => {
    let result = mount(t, [{ id: 'a', label: 'Alpha' }, nestedSnapshot()])
    let container = result.container as HTMLElement
    assert.ok(
      await waitFor(
        t,
        () => container.querySelector('[data-nested-item-menu-button="c1"]') !== null,
      ),
    )
    let kebab = container.querySelector<HTMLButtonElement>('[data-nested-item-menu-button="c1"]')!
    await result.act(() => kebab.click())
    assert.ok(container.querySelector('[data-nested-item-menu="c1"]'))

    await result.act(() =>
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
    )
    assert.ok(
      await waitFor(t, () => container.querySelector('[data-nested-item-menu="c1"]') === null),
      'Escape closes the nested menu',
    )
    assert.ok(
      await waitFor(
        t,
        () => document.activeElement?.getAttribute('data-nested-item-menu-button') === 'c1',
      ),
      'Escape returns focus to the nested kebab trigger',
    )

    await result.act(() => kebab.click())
    assert.ok(container.querySelector('[data-nested-item-menu="c1"]'))
    await result.act(() => {
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    })
    assert.equal(
      container.querySelector('[data-nested-item-menu="c1"]'),
      null,
      'an outside pointerdown closes the nested menu',
    )
  })

  it('moves and deletes inner items through their ... menu and autosaves', async (t) => {
    let result = mount(t, [{ id: 'a', label: 'Alpha' }, nestedSnapshot()])
    let container = result.container as HTMLElement
    assert.ok(
      await waitFor(
        t,
        () => container.querySelector('[data-nested-item-menu-button="c1"]') !== null,
      ),
    )
    let innerLabels = () =>
      [...container.querySelectorAll('[data-nested-item]')].map((row) =>
        row.querySelector('span')?.textContent?.trim(),
      )
    assert.deepEqual(innerLabels(), ['Milch', 'Brot'])

    let c1Kebab = container.querySelector<HTMLButtonElement>('[data-nested-item-menu-button="c1"]')!
    await result.act(() => c1Kebab.click())
    let menu = container.querySelector<HTMLElement>('[data-nested-item-menu="c1"]')
    assert.ok(menu, 'the nested row menu opens')
    let labels = [...menu!.querySelectorAll('button')].map((button) => button.textContent?.trim())
    assert.ok(labels.includes('Nach oben'))
    assert.ok(labels.includes('Nach unten'))
    assert.ok(labels.includes('Löschen'))
    assert.equal(
      menu!.querySelector('[data-nested-row-action="up"]')?.getAttribute('aria-disabled'),
      'true',
      'the first inner row cannot move further up',
    )
    assert.equal(
      menu!.querySelector('[data-nested-row-action="down"]')?.getAttribute('aria-disabled'),
      null,
    )

    let c1RowBeforeMove = container.querySelector('[data-nested-item="c1"]')
    let c2RowBeforeMove = container.querySelector('[data-nested-item="c2"]')
    assert.ok(c1RowBeforeMove && c2RowBeforeMove)
    await result.act(() =>
      menu!.querySelector<HTMLButtonElement>('[data-nested-row-action="down"]')!.click(),
    )
    assert.ok(
      await waitFor(t, () => innerLabels().join(',') === 'Brot,Milch'),
      'down swaps the inner rows inside the nested list',
    )
    assert.equal(
      container.querySelector('[data-nested-item="c2"]'),
      c2RowBeforeMove,
      'reordering keeps the moved row DOM node mounted (stable item key)',
    )
    assert.equal(
      container.querySelector('[data-nested-item="c1"]'),
      c1RowBeforeMove,
      'reordering keeps the sibling row DOM node mounted (no index in the key)',
    )
    assert.equal(
      container.querySelector('[data-nested-item-menu="c1"]'),
      null,
      'choosing a move action closes the menu',
    )
    assert.ok(
      await waitFor(
        t,
        () => document.activeElement?.getAttribute('data-nested-item-menu-button') === 'c1',
      ),
      'focus follows the moved inner row',
    )
    assert.ok(
      await waitFor(t, () =>
        calls.some((call) => call.url === '/lists/7' && call.method === 'PATCH'),
      ),
      'the nested reorder autosaves',
    )
    let reorderSave = calls
      .filter((call) => call.url === '/lists/7' && call.method === 'PATCH')
      .at(-1)!
    let reordered = reorderSave.body?.items as Array<{
      id: string
      items?: Array<{ id: string }>
    }>
    assert.deepEqual(
      reordered[1]!.items!.map((child) => child.id),
      ['c2', 'c1'],
      'the PATCH carries the swapped nested order',
    )

    let c2Kebab = container.querySelector<HTMLButtonElement>('[data-nested-item-menu-button="c2"]')!
    await result.act(() => c2Kebab.click())
    let deleteButton = container.querySelector<HTMLButtonElement>(
      '[data-nested-item-menu="c2"] [data-nested-row-action="delete"]',
    )!
    await result.act(() => deleteButton.click())
    assert.ok(
      await waitFor(t, () => innerLabels().join(',') === 'Milch'),
      'delete removes only the chosen inner row',
    )
    assert.ok(
      await waitFor(
        t,
        () => document.activeElement?.getAttribute('data-nested-item-menu-button') === 'c1',
      ),
      'focus moves to the surviving sibling',
    )
    assert.ok(
      await waitFor(t, () => {
        let patches = calls.filter((call) => call.url === '/lists/7' && call.method === 'PATCH')
        let last = patches.at(-1)
        let saved = last?.body?.items as Array<{ items?: Array<{ id: string }> }> | undefined
        return saved?.[1]?.items?.length === 1
      }),
      'the nested delete autosaves',
    )
    let deleteSave = calls
      .filter((call) => call.url === '/lists/7' && call.method === 'PATCH')
      .at(-1)!
    let afterDelete = deleteSave.body?.items as Array<{
      items?: Array<{ id: string; label: string }>
    }>
    assert.deepEqual(
      afterDelete[1]!.items!.map((child) => child.id),
      ['c1'],
    )
    assert.ok(container.textContent?.includes('Rückgängig'), 'the nested delete offers undo')
  })
})
