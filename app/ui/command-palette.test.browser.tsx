import { afterEach, describe, it } from 'remix/test'
import * as assert from 'remix/assert'
import { render } from 'remix/component/test'

import { CommandPaletteHost, type CommandPaletteItem } from './command-palette.browser.tsx'

const items: CommandPaletteItem[] = [
  { label: 'Home', href: '/', group: 'Navigation' },
  { label: 'Dashboard', href: '/admin', group: 'Admin' },
  { label: 'Benutzer', href: '/admin/users', group: 'Admin' },
  { label: 'Einstellungen', href: '/settings', group: 'Schnellzugriff' },
]

let result: ReturnType<typeof render> | null = null
let container: HTMLElement | null = null

function mountHost() {
  container = document.createElement('div')
  document.body.append(container)
  result = render(<CommandPaletteHost items={items} />, { container })
}

function dialog(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-command-palette-dialog]')
}

async function waitFor<T>(read: () => T | null | undefined, label: string): Promise<T> {
  for (let i = 0; i < 300; i++) {
    let value = read()
    if (value) return value
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error(`${label} did not appear`)
}

async function waitForDialogClosed(): Promise<void> {
  for (let i = 0; i < 300; i++) {
    let surface = dialog()
    // Once opened the vendor keeps the closed surface mounted but hidden.
    if (!surface || getComputedStyle(surface).display === 'none') return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  assert.fail('command palette dialog did not close')
}

afterEach(() => {
  result?.cleanup()
  result = null
  container?.remove()
  container = null
})

describe('CommandPaletteHost', () => {
  it('opens the lazily loaded palette with Ctrl/Cmd+K and filters items', async () => {
    mountHost()
    await result!.act(() => undefined)

    assert.equal(dialog(), null, 'the heavy dialog is not mounted before first intent')

    await result!.act(() => {
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }),
      )
    })

    await waitFor(() => dialog(), 'command palette dialog')
    let input = dialog()!.querySelector<HTMLInputElement>('input[type="search"]')
    assert.ok(input, 'the palette renders its search input')
    await result!.act(() => undefined)
    assert.equal(document.activeElement, input, 'opening focuses the search input')
    assert.equal(dialog()!.querySelectorAll('[role="option"]').length, items.length)

    await result!.act(() => {
      input!.value = 'dash'
      input!.dispatchEvent(new Event('input', { bubbles: true }))
    })

    let options = [...dialog()!.querySelectorAll<HTMLElement>('[role="option"]')]
    assert.equal(options.length, 1, 'filtering narrows the command list')
    assert.ok(options[0]!.textContent?.includes('Dashboard'))
  })

  it('navigates results with arrow keys, closes on Escape, and restores trigger focus', async () => {
    mountHost()
    await result!.act(() => undefined)

    let trigger = container!.querySelector<HTMLButtonElement>('[data-command-palette-trigger]')
    assert.ok(trigger, 'the shell host renders a trigger button')
    await result!.act(() => trigger!.click())

    await waitFor(() => dialog(), 'command palette dialog')
    let input = dialog()!.querySelector<HTMLInputElement>('input[type="search"]')!
    await result!.act(() => undefined)
    assert.equal(document.activeElement, input)

    await result!.act(() => {
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }),
      )
    })

    let selected = dialog()!.querySelector<HTMLElement>('[role="option"][aria-selected="true"]')
    assert.ok(selected?.textContent?.includes('Dashboard'), 'ArrowDown moves the active option')
    let focusedInput = dialog()!.querySelector<HTMLInputElement>('input[type="search"]')
    assert.equal(document.activeElement, focusedInput, 'ArrowDown keeps focus in the search input')

    await result!.act(() => {
      focusedInput!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      )
    })
    await waitForDialogClosed()

    for (let i = 0; i < 100; i++) {
      if ((document.activeElement as Element | null) === trigger) break
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    assert.equal(document.activeElement, trigger, 'closing restores the trigger focus')
  })
})
