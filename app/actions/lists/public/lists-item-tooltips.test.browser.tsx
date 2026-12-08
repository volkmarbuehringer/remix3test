import { afterEach, beforeEach, describe, it } from 'remix/test'
import * as assert from 'remix/assert'
import { render } from 'remix/component/test'

import { ListsClient } from './lists-client.tsx'

// The item action cluster is hover/focus-revealed and lives inside the lists
// client entry, so its icon controls can use the shared tooltip rather than a
// native title. The popup portals to <body>, and the row keeps its toolbar
// revealed while the tooltip is open.

const originalFetch = window.fetch
let cleanup: (() => void) | null = null

function mount() {
  window.fetch = (async () =>
    new Response(
      JSON.stringify({
        id: 7,
        title: 'Tooltips',
        description: '',
        items: [
          { id: 'a', label: 'Alpha' },
          { id: 'b', label: 'Beta' },
        ],
        updated_at: 222,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )) as typeof window.fetch

  let result = render(
    <ListsClient
      initialState={{
        id: 7,
        title: 'Tooltips',
        description: '',
        items: [
          { id: 'a', label: 'Alpha' },
          { id: 'b', label: 'Beta' },
        ],
        updated_at: 111,
      }}
    />,
  )
  cleanup = result.cleanup
  return result
}

function rowAction(container: HTMLElement, id: string, label: string): HTMLButtonElement {
  let button = container.querySelector(
    `[data-item-id="${id}"] [data-item-actions] button[aria-label="${label}"]`,
  )
  assert.ok(button, `${label} action must render`)
  return button as HTMLButtonElement
}

function tooltipWithText(text: string): HTMLElement | undefined {
  return [...document.querySelectorAll<HTMLElement>('[data-app-tooltip]')].find(
    (node) => node.textContent?.trim() === text,
  )
}

beforeEach(() => {
  window.fetch = originalFetch
})

afterEach(() => {
  window.fetch = originalFetch
  cleanup?.()
  cleanup = null
})

describe('lists item action tooltips', () => {
  it('replaces the native title and pins the row toolbar while the tooltip is open', async (t) => {
    let result = mount()
    let container = result.container as HTMLElement
    let remove = rowAction(container, 'a', 'Löschen')

    assert.equal(remove.hasAttribute('title'), false, 'native title would double the tooltip')

    // The overlay cluster is display:none at the browser-test viewport, and a
    // display:none button cannot take focus. Reveal it as the desktop row
    // hover/focus rule would.
    let cluster = remove.closest('[data-item-actions]') as HTMLElement
    cluster.style.display = 'inline-flex'
    cluster.style.opacity = '1'
    cluster.style.pointerEvents = 'auto'

    await result.act(() => remove.focus({ focusVisible: true }))
    // The popup mounts lazily on first open.
    assert.ok(await t.waitFor(() => tooltipWithText('Löschen') !== undefined))
    let popup = tooltipWithText('Löschen')!
    await t.waitFor(() => popup.hasAttribute('data-open'))
    assert.equal(popup.textContent?.trim(), remove.getAttribute('aria-label'))
    let row = remove.closest('[data-item-id]') as HTMLElement
    assert.ok(
      await t.waitFor(() => row.hasAttribute('data-tooltip-open')),
      'the row toolbar must stay revealed under its tooltip',
    )

    // Moving to a neighboring action in the group opens instantly instead of
    // fading, so the pair never reads as two overlapping surfaces.
    let edit = rowAction(container, 'a', 'Bearbeiten')
    await result.act(() =>
      edit.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' })),
    )
    await t.waitFor(() => popup.hasAttribute('data-open') === false)
    let openPopup = document.querySelector<HTMLElement>('[data-app-tooltip][data-open]')
    assert.equal(openPopup?.textContent?.trim(), 'Bearbeiten')
    assert.ok(openPopup?.hasAttribute('data-instant'), 'warm group swaps skip the fade')

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await t.waitFor(() => document.querySelector('[data-app-tooltip][data-open]') === null)
    assert.equal(
      row.hasAttribute('data-tooltip-open'),
      false,
      'closing the tooltip releases the row toolbar',
    )
  })

  it('keeps the kebab free of a native title and opens its tooltip on focus', async (t) => {
    let result = mount()
    let container = result.container as HTMLElement
    let kebab = container.querySelector('[data-item-menu-button="b"]') as HTMLButtonElement

    assert.equal(kebab.hasAttribute('title'), false, 'native title would double the tooltip')

    await result.act(() => kebab.focus({ focusVisible: true }))
    assert.ok(await t.waitFor(() => tooltipWithText('Weitere Aktionen') !== undefined))
    let popup = tooltipWithText('Weitere Aktionen')!
    await t.waitFor(() => popup.hasAttribute('data-open'))
  })

  it('exposes the undo shortcut on the chip it belongs to', async (t) => {
    let result = mount()
    let container = result.container as HTMLElement
    let remove = rowAction(container, 'a', 'Löschen')

    await result.act(() => remove.click())
    await t.waitFor(() => container.querySelector('[data-item-id="a"]') === null)

    let undo = [...container.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Rückgängig'),
    )
    assert.ok(undo, 'the undo chip must appear after deleting an item')
    assert.equal(undo!.getAttribute('aria-keyshortcuts'), 'Control+Z Meta+Z')
    assert.equal(undo!.hasAttribute('title'), false)

    await result.act(() => undo!.focus({ focusVisible: true }))
    let undoLabel = 'Rückgängig (Strg/Cmd+Z) – verfügbar bis zur nächsten Änderung'
    assert.ok(await t.waitFor(() => tooltipWithText(undoLabel) !== undefined))
    let popup = tooltipWithText(undoLabel)!
    await t.waitFor(() => popup.hasAttribute('data-open'))
  })
})
