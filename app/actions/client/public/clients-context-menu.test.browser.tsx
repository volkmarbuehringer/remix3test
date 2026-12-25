import { describe, it, beforeEach, afterEach } from 'remix/test'
import * as assert from 'remix/assert'
import { render } from 'remix/component/test'
import { MenuSelectEvent } from '@remix-run/ui/menu'

import { AdminRowDeleteUndo } from '../../../ui/admin-row-delete-undo.browser.tsx'
import { ClientsContextMenu } from './clients-context-menu.tsx'

// Client-grid row menu. Same right-click harness as the admin menus, plus the
// status-dependent Activate/Deactivate item (the entry re-renders on right-click
// from the row's data-status, so the right-click is wrapped in act()). Delete
// goes through the page's AdminRowDeleteUndo entry instead of a confirm dialog.

let fixture: HTMLElement | null = null
let cleanups: Array<() => void> = []
let deleteSubmits = 0
let toggleSubmits = 0

function setup(status = 'Pending', undoTimeoutMs = 80) {
  let host = document.createElement('div')
  host.innerHTML = `
    <table data-clients-table>
      <tbody>
        <tr data-row-id="5" data-status="${status}">
          <td>Row</td>
          <td>
            <form
              data-delete-form="5"
              data-undo-delete
              data-undo-message="Kunde &quot;Row&quot; entfernt."
              action="/admin/clients/5"
            >
              <button type="submit">Löschen</button>
            </form>
            <form data-toggle-form="5" action="/admin/clients/5/toggle"></form>
          </td>
        </tr>
      </tbody>
    </table>
  `
  document.body.appendChild(host)
  fixture = host

  deleteSubmits = 0
  toggleSubmits = 0
  ;(host.querySelector('form[data-delete-form="5"]') as HTMLFormElement).addEventListener(
    'submit',
    (event) => {
      if (!event.defaultPrevented) deleteSubmits++
      event.preventDefault()
    },
  )
  ;(host.querySelector('form[data-toggle-form="5"]') as HTMLFormElement).addEventListener(
    'submit',
    (event) => {
      event.preventDefault()
      toggleSubmits++
    },
  )

  let result = render(
    <div>
      <ClientsContextMenu />
      <AdminRowDeleteUndo timeoutMs={undoTimeoutMs} />
    </div>,
  )
  cleanups.push(result.cleanup)
  return { host, container: result.container, act: result.act }
}

function rightClick(target: Element, clientX = 12, clientY = 34): MouseEvent {
  let event = new MouseEvent('contextmenu', {
    bubbles: true,
    cancelable: true,
    clientX,
    clientY,
  })
  target.dispatchEvent(event)
  return event
}

function rowOf(host: HTMLElement): HTMLElement {
  return host.querySelector('[data-row-id="5"]') as HTMLElement
}

function positionedTrigger(container: HTMLElement): HTMLElement | null {
  return (
    [...container.querySelectorAll<HTMLElement>('*')].find(
      (el) => el.style.left !== '' && el.style.top !== '',
    ) ?? null
  )
}

function menuText(): string {
  return document.querySelector('[role="menu"]')?.textContent ?? ''
}

function selectItem(name: string) {
  let menuList = document.querySelector('[role="menu"]')
  assert.ok(menuList, 'the menu list should render')
  menuList!.dispatchEvent(
    new MenuSelectEvent({ id: name, label: name, name, type: 'item', value: null }),
  )
}

beforeEach(() => {
  deleteSubmits = 0
  toggleSubmits = 0
})

afterEach(() => {
  for (let cleanup of cleanups) cleanup()
  cleanups = []
  fixture?.remove()
  fixture = null
})

describe('ClientsContextMenu', () => {
  it('captures a right-clicked row and positions the menu trigger', async () => {
    let { host, container, act } = setup()
    let event: MouseEvent | undefined

    await act(() => {
      event = rightClick(rowOf(host), 12, 34)
    })

    assert.equal(event!.defaultPrevented, true, 'the browser menu is suppressed')
    let trigger = positionedTrigger(container)
    assert.ok(trigger, 'the trigger should be positioned at the pointer')
    assert.equal(trigger!.style.left, '12px')
    assert.equal(trigger!.style.top, '34px')
  })

  it('ignores a right-click that misses every row', () => {
    let { host, container } = setup()
    let table = host.querySelector('[data-clients-table]') as HTMLElement

    let event = rightClick(table, 5, 6)

    assert.equal(event.defaultPrevented, true, 'the browser menu is suppressed')
    assert.equal(positionedTrigger(container), null, 'no row -> no trigger positioning')
  })

  it('offers Aktivieren for a non-active row and submits the toggle form', async () => {
    let { host, act } = setup('Pending')

    await act(() => {
      rightClick(rowOf(host))
    })

    assert.ok(menuText().includes('Aktivieren'))
    assert.ok(!menuText().includes('Deaktivieren'))

    selectItem('activate')
    assert.equal(toggleSubmits, 1)
  })

  it('offers Deaktivieren for an active row and submits the toggle form', async () => {
    let { host, act } = setup('Active')

    await act(() => {
      rightClick(rowOf(host))
    })

    assert.ok(menuText().includes('Deaktivieren'))
    assert.ok(!menuText().includes('Aktivieren'))

    selectItem('deactivate')
    assert.equal(toggleSubmits, 1)
  })

  it('stages a row delete through the context menu and restores it on undo', async () => {
    let { host, act } = setup()
    await act(() => undefined)

    await act(() => {
      rightClick(rowOf(host))
    })
    selectItem('delete')

    let row = rowOf(host)
    assert.equal(deleteSubmits, 0, 'nothing submits while undo is offered')
    assert.equal(row.hidden, true, 'the row hides immediately')
    let notice = document.querySelector<HTMLTableRowElement>('tr[data-undo-notice]')
    assert.ok(notice, 'an inline undo notice replaces the row')
    assert.ok(notice!.textContent?.includes('Kunde "Row" entfernt.'))
    let undo = notice!.querySelector<HTMLButtonElement>('[data-undo-action]')
    assert.ok(undo, 'the notice offers Undo')
    assert.equal(document.activeElement, undo, 'focus moves to Undo')

    await act(() => undo!.click())
    assert.equal(row.hidden, false, 'undo restores the row')
    assert.equal(document.querySelector('tr[data-undo-notice]'), null)
    assert.equal(deleteSubmits, 0, 'undo never submits the delete form')
  })

  it('commits the staged delete after the undo window expires', async () => {
    let { host, act } = setup('Pending', 60)
    await act(() => undefined)

    await act(() => {
      rightClick(rowOf(host))
    })
    selectItem('delete')

    assert.equal(deleteSubmits, 0)
    let deadline = Date.now() + 3000
    while (deleteSubmits === 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    assert.equal(deleteSubmits, 1, 'the delete form submits once the undo window expires')
  })
})
