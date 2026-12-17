import { afterEach, beforeEach, describe, it } from 'remix/test'
import * as assert from 'remix/assert'
import { render } from 'remix/component/test'

import { ListsClient } from './lists-client.tsx'
import type { ListInitialState } from './lists-state.ts'

// The "Weitere Aktionen" menu is the shared menu primitive: opening, dismissal,
// focus restoration, arrow/typeahead navigation, and the checkbox role come
// from `@remix-run/ui/menu`; these tests pin the list-specific wiring around it
// (reverse view state, disabled actions, confirmed clear-all, help focus).
// The folded toolbar actions stay visible by forcing the narrow breakpoint.

const originalFetch = window.fetch
const originalMatchMedia = window.matchMedia
let cleanup: (() => void) | null = null

function stubFetch() {
  window.fetch = (async () =>
    new Response(
      JSON.stringify({ id: 7, title: 'Menü', description: '', items: [], updated_at: 111 }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )) as typeof window.fetch
}

function stubViewport(narrow: boolean) {
  window.matchMedia = ((query: string) => {
    if (query.includes('768px')) {
      return {
        matches: narrow,
        media: query,
        onchange: null,
        addEventListener() {},
        removeEventListener() {},
        addListener() {},
        removeListener() {},
        dispatchEvent: () => false,
      } as unknown as MediaQueryList
    }
    return originalMatchMedia.call(window, query)
  }) as typeof window.matchMedia
}

function mount(items: ListInitialState['items'], narrow = true) {
  stubFetch()
  stubViewport(narrow)
  let result = render(
    <ListsClient
      initialState={{
        id: 7,
        title: 'Menü',
        description: '',
        items,
        updated_at: 111,
      }}
    />,
  )
  cleanup = result.cleanup
  return result
}

type Mounted = ReturnType<typeof mount>

async function waitFor(predicate: () => boolean, timeout = 3000): Promise<boolean> {
  let deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (predicate()) return true
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  return predicate()
}

function triggerOf(result: Mounted): HTMLButtonElement {
  let trigger = result.container.querySelector('[data-lists-more-trigger]')
  assert.ok(trigger, 'the overflow menu trigger must render')
  return trigger as HTMLButtonElement
}

function menuOf(): HTMLElement {
  let menu = document.querySelector<HTMLElement>('[data-lists-more-menu]')
  assert.ok(menu, 'the overflow menu must render')
  return menu
}

function itemByText(text: string): HTMLElement | undefined {
  return [...menuOf().querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((item) =>
    item.textContent?.includes(text),
  )
}

function requireItem(text: string): HTMLElement {
  let item = itemByText(text)
  assert.ok(item, `the overflow menu must offer "${text}"`)
  return item
}

async function openMenu(result: Mounted): Promise<HTMLElement> {
  let trigger = triggerOf(result)
  let deadline = Date.now() + 3000
  while (Date.now() < deadline) {
    if (trigger.getAttribute('aria-expanded') === 'true') return menuOf()
    await result.act(() => trigger.click())
    if (await waitFor(() => trigger.getAttribute('aria-expanded') === 'true', 300)) {
      return menuOf()
    }
  }
  throw new Error('clicking the trigger must open the menu')
}

async function settle(result: Mounted) {
  await result.act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)))
}

function pressEscape() {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
}

function pressKey(key: string) {
  let target = document.activeElement ?? document.body
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
}

function itemIds(container: HTMLElement): string[] {
  return [...container.querySelectorAll('[data-item-id]')].map(
    (item) => item.getAttribute('data-item-id') ?? '',
  )
}

beforeEach(() => {
  window.fetch = originalFetch
  window.matchMedia = originalMatchMedia
})

afterEach(() => {
  cleanup?.()
  cleanup = null
  window.fetch = originalFetch
  window.matchMedia = originalMatchMedia
})

describe('lists overflow menu', () => {
  it('opens on click and on Enter, and Escape closes it and restores trigger focus', async () => {
    let result = mount([{ id: 'a', label: 'Alpha' }])
    let trigger = triggerOf(result)

    await openMenu(result)
    assert.equal(
      trigger.getAttribute('title'),
      null,
      'the shared tooltip replaces the native title',
    )
    assert.ok(
      await waitFor(() => document.activeElement?.getAttribute('role') === 'menu'),
      'opening focuses the menu list',
    )

    pressEscape()
    assert.ok(
      await waitFor(() => trigger.getAttribute('aria-expanded') === 'false'),
      'Escape closes the menu',
    )
    assert.ok(
      await waitFor(() => document.activeElement === triggerOf(result)),
      'closing restores focus to the trigger',
    )

    let reopened = triggerOf(result)
    await result.act(() => {
      reopened.focus()
      reopened.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    assert.ok(
      await waitFor(() => triggerOf(result).getAttribute('aria-expanded') === 'true'),
      'Enter opens the menu',
    )
  })

  it('navigates with arrows and typeahead', async () => {
    let result = mount([{ id: 'a', label: 'Alpha' }])
    await openMenu(result)

    await result.act(() => pressKey('ArrowDown'))
    assert.ok(
      await waitFor(
        () => document.activeElement?.textContent?.includes('Ansicht umkehren') === true,
      ),
      'ArrowDown focuses the first enabled item',
    )

    await result.act(() => pressKey('ArrowDown'))
    assert.ok(
      await waitFor(
        () => document.activeElement?.textContent?.includes('Ansicht mischen') === true,
      ),
      'ArrowDown moves to the next item',
    )

    await result.act(() => pressKey('h'))
    assert.ok(
      await waitFor(() => document.activeElement?.textContent?.includes('Tastatur-Hilfe') === true),
      'typeahead jumps to a matching item',
    )
  })

  it('toggles reverse view through the checkbox item', async () => {
    let result = mount([
      { id: 'a', label: 'Alpha' },
      { id: 'b', label: 'Beta' },
    ])
    await openMenu(result)

    let reverse = requireItem('Ansicht umkehren')
    assert.equal(reverse.getAttribute('role'), 'menuitemcheckbox')
    assert.equal(reverse.getAttribute('aria-checked'), 'false')

    await result.act(() => reverse.click())
    assert.ok(
      await waitFor(() => itemIds(result.container).join(',') === 'b,a'),
      'the checkbox toggles the view order',
    )
    assert.ok(
      await waitFor(() => triggerOf(result).getAttribute('aria-expanded') === 'false'),
      'selecting the item closes the menu',
    )

    await openMenu(result)
    assert.equal(requireItem('Ansicht umkehren').getAttribute('aria-checked'), 'true')
  })

  it('disables actions that have nothing to act on', async () => {
    let result = mount([{ id: 'a', label: 'Alpha' }])
    await openMenu(result)

    let clearDone = requireItem('Nur Erledigte löschen')
    let deleteSelected = requireItem('Auswahl löschen')
    let clearAll = requireItem('Alle löschen')
    assert.equal(clearDone.getAttribute('aria-disabled'), 'true')
    assert.equal(deleteSelected.getAttribute('aria-disabled'), 'true')
    assert.equal(clearAll.getAttribute('aria-disabled'), null)
    assert.equal(
      clearDone.getAttribute('title'),
      'Alle erledigten Elemente aus der Liste entfernen',
      'the explanatory title stays reachable',
    )

    await result.act(() => clearDone.click())
    assert.ok(
      await waitFor(() => triggerOf(result).getAttribute('aria-expanded') === 'true'),
      'a disabled item does not activate or close the menu',
    )
    assert.deepEqual(itemIds(result.container), ['a'])
  })

  it('disables clear-all on an empty list', async () => {
    let result = mount([])
    await openMenu(result)

    let clearAll = requireItem('Alle löschen')
    assert.equal(clearAll.getAttribute('aria-disabled'), 'true')
    await result.act(() => clearAll.click())

    assert.equal(requireItem('Alle löschen').textContent?.trim(), '✕ Alle löschen')
  })

  it('asks for confirmation before clearing all and still offers undo', async () => {
    let result = mount([
      { id: 'a', label: 'Alpha' },
      { id: 'b', label: 'Beta' },
    ])
    let confirmCalls: string[] = []
    let answer = false
    let originalConfirm = window.confirm
    window.confirm = ((message?: string) => {
      confirmCalls.push(message ?? '')
      return answer
    }) as typeof window.confirm
    try {
      await openMenu(result)

      await result.act(() => requireItem('Alle löschen').click())
      assert.ok(
        await waitFor(() => triggerOf(result).getAttribute('aria-expanded') === 'false'),
        'selecting the action closes the menu',
      )
      assert.deepEqual(itemIds(result.container), ['a', 'b'], 'cancelling keeps the items')
      assert.deepEqual(confirmCalls, ['Alle 2 Einträge dieser Liste wirklich löschen?'])

      answer = true
      await openMenu(result)
      await result.act(() => requireItem('Alle löschen').click())
      assert.ok(
        await waitFor(() => itemIds(result.container).length === 0),
        'confirming clears the list',
      )
      assert.ok(
        [...result.container.querySelectorAll('button')].some((button) =>
          button.textContent?.includes('Rückgängig'),
        ),
        'clear-all still offers undo',
      )
    } finally {
      window.confirm = originalConfirm
    }
  })

  it('opens the help sheet from the folded action and restores focus to the trigger', async () => {
    let result = mount([{ id: 'a', label: 'Alpha' }])
    await openMenu(result)

    await result.act(() => requireItem('Tastatur-Hilfe').click())
    assert.ok(
      await waitFor(() => result.container.querySelector('[data-help-dialog]') !== null),
      'the help sheet opens from the menu',
    )

    let dialog = result.container.querySelector<HTMLDialogElement>('[data-help-overlay]')
    assert.ok(dialog)
    await result.act(() => dialog!.close())
    assert.ok(
      await waitFor(() => result.container.querySelector('[data-help-dialog]') === null),
      'closing the sheet removes it',
    )
    assert.ok(
      await waitFor(() => document.activeElement === triggerOf(result)),
      'closing restores focus to the menu trigger',
    )
    await settle(result)
  })

  it('folds the toolbar actions out of the menu on wide viewports', async () => {
    let result = mount([{ id: 'a', label: 'Alpha', done: true }], false)
    await openMenu(result)

    let reverse = requireItem('Ansicht umkehren')
    assert.equal(reverse.hidden, true)
    assert.equal(
      getComputedStyle(reverse).display,
      'none',
      'the hidden attribute must also remove the item from layout',
    )
    assert.equal(requireItem('Ansicht mischen').hidden, true)
    assert.equal(requireItem('Tastatur-Hilfe').hidden, true)

    await result.act(() => pressKey('ArrowDown'))
    assert.ok(
      await waitFor(
        () => document.activeElement?.textContent?.includes('Nur Erledigte löschen') === true,
      ),
      'keyboard navigation skips the folded actions on desktop',
    )
  })
})
