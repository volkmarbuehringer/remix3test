import { describe, it, afterEach } from 'remix/test'
import * as assert from 'remix/assert'
import { render } from 'remix/component/test'

import { createRowContextMenu } from './row-context-menu.tsx'

// ---------------------------------------------------------------------------
// createRowContextMenu — delegated contextmenu wiring lifetime.
//
// The hidden trigger's ref queries the table and attaches the delegated
// contextmenu listener. That listener is element/ref-owned and must use the
// ref signal (guide 05 §"DOM references, global events, and cleanup"), not a
// manual handle.signal cleanup, so a replaced ref node cannot leave the old
// table listener behind.
// ---------------------------------------------------------------------------

let fixture: HTMLElement | null = null
let cleanup: (() => void) | null = null

afterEach(() => {
  cleanup?.()
  cleanup = null
  fixture?.remove()
  fixture = null
  for (let style of document.head.querySelectorAll('style[data-rmx-style]')) style.remove()
})

describe('createRowContextMenu listener lifetime', () => {
  it('binds the delegated table listener to the ref lifetime signal', () => {
    fixture = document.createElement('div')
    fixture.innerHTML = `
      <table data-test-menu-table>
        <tbody>
          <tr data-row-id="7"><td>Row</td></tr>
        </tbody>
      </table>
    `
    document.body.appendChild(fixture)
    let table = fixture.querySelector<HTMLTableElement>('[data-test-menu-table]')!
    let original = table.addEventListener.bind(table)
    let seen: AddEventListenerOptions | boolean | undefined
    table.addEventListener = ((
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | AddEventListenerOptions,
    ) => {
      if (type === 'contextmenu') seen = options
      original(type, listener, options)
    }) as typeof table.addEventListener

    let RowMenu = createRowContextMenu({
      label: 'Test actions',
      tableSelector: '[data-test-menu-table]',
      items: () => null,
      onSelect: () => {},
    })
    let result = render(<RowMenu />)
    cleanup = result.cleanup

    assert.ok(seen && typeof seen === 'object' && seen.signal instanceof AbortSignal)
  })
})
