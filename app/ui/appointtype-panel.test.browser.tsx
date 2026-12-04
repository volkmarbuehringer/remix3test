import { describe, it, afterEach } from 'remix/test'
import * as assert from 'remix/assert'
import { render, type RenderResult } from 'remix/component/test'
import type { Handle, RemixNode } from 'remix/component'
import { MenuSelectEvent } from '@remix-run/ui/menu'

import { AppointTypePanel } from './appointtype-panel.browser.tsx'
import { ConfirmDelete } from './confirm-delete.browser.tsx'
import { getTypeDragState, setTypeDragState } from '../utils/appointtype-drag.ts'

// ---------------------------------------------------------------------------
// AppointTypePanel — the schedule page's type list (add / rename / drag arm).
//
// Self-contained client entry: it renders its own DOM from server props (the
// type list and CSRF token), refreshed by the frame after a write. The tests
// stub window.fetch (POST/PATCH contracts) and drive the real state machine:
// click row → focused inline rename input, Enter/blur → commit, Escape →
// cancel; "+ Typ hinzufügen" → focused add row, empty title → silently
// cancelled; pointerdown/up → the shared drag store the calendar grid reads.
//
// The entry is mounted by calling its factory with a synthetic handle whose
// frame.reload() is a spy: the render()-harness root frame stub throws
// `reload not implemented` (only real DOM frame runtimes wire reload →
// resolveFrame), so handle.frame?.reload() would throw into the fetch chain
// instead of proving the success/failure branches. The re-render is routed to
// the test root exactly as the runtime would. Context-menu selection is
// covered by admin-context-menus.test.browser.tsx, the server routes by their
// tests.
// ---------------------------------------------------------------------------

const DATA = {
  types: [
    { id: 1, title: 'Beratung', user_id: 1, created_at: 0, updated_at: 0 },
    { id: 2, title: 'Workshop', user_id: 1, created_at: 0, updated_at: 0 },
  ],
  csrfToken: 'csrf-panel',
  appointmentTypesHref: '/admin/appointment-types',
}

interface FetchCall {
  url: string
  method: string
  headers: Record<string, string>
  body: string | undefined
}

const originalFetch = window.fetch
const originalConfirm = window.confirm

let result: RenderResult | null = null
let confirmResult: RenderResult | null = null
let controller: AbortController | null = null
let calls: FetchCall[] = []
let reloads = 0

function stubFetch(status = 200): void {
  calls = []
  reloads = 0
  window.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: String(input),
      method: (init?.method ?? 'GET').toUpperCase(),
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: init?.body ? String(init.body) : undefined,
    })
    return new Response('{}', { status })
  }) as typeof window.fetch
}

async function mountPanel(): Promise<RenderResult> {
  controller = new AbortController()
  let renderFn: (() => RemixNode) | null = null
  let handle = {
    props: {
      csrfToken: DATA.csrfToken,
      types: DATA.types,
      appointmentTypesHref: DATA.appointmentTypesHref,
    },
    signal: controller.signal,
    frame: {
      reload: async () => {
        reloads++
      },
    },
    // The runtime re-invokes the render function through the handle; mirror
    // that onto the test root.
    update: () => {
      if (result && renderFn) result.root.render(<div>{renderFn()}</div>)
    },
  } as unknown as Handle<{
    csrfToken: string
    types: typeof DATA.types
    appointmentTypesHref: string
  }>

  renderFn = AppointTypePanel(handle) as unknown as () => RemixNode
  result = render(<div>{renderFn()}</div>)
  await result.act(() => undefined)
  return result
}

function panel(): HTMLElement {
  let node = result?.container.querySelector('[data-types-panel]')
  assert.ok(node, 'the panel must render')
  return node as HTMLElement
}

function typeRow(id: 1 | 2): HTMLElement {
  let row = panel().querySelector(`[data-type-id="${id}"]`)
  assert.ok(row, `type row ${id} must exist`)
  return row as HTMLElement
}

function addButton(): HTMLElement {
  let btn = [...panel().querySelectorAll('button')].find((b) =>
    b.textContent?.includes('Typ hinzufügen'),
  )
  assert.ok(btn, 'the add button must exist')
  return btn
}

function renameInput(label: string): HTMLInputElement | null {
  return panel().querySelector(`input[aria-label="${label}"]`)
}

function key(input: HTMLInputElement, keyName: string): void {
  input.dispatchEvent(
    new KeyboardEvent('keydown', { key: keyName, bubbles: true, cancelable: true }),
  )
}

async function waitForTaskState(
  predicate: () => boolean,
  description: string,
  turns = 100,
): Promise<void> {
  for (let turn = 0; turn < turns; turn++) {
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  assert.ok(predicate(), description)
}

afterEach(() => {
  window.fetch = originalFetch
  window.confirm = originalConfirm
  controller?.abort()
  controller = null
  result?.cleanup()
  result = null
  confirmResult?.cleanup()
  confirmResult = null
  setTypeDragState(null)
  // The test harness re-renders the entry through `result.root.render`, which
  // can orphan an already-mounted portal destination. Remove any leftover menu
  // surfaces so later tests query the current tree, not a stale portal.
  for (let surface of document.querySelectorAll('[data-popover]')) {
    let parent = surface.parentElement
    if (parent?.id.endsWith('-portal')) parent.remove()
    else surface.remove()
  }
})

describe('AppointTypePanel', () => {
  it('renders the server types as rows', async () => {
    stubFetch()
    await mountPanel()

    assert.equal(typeRow(1).textContent?.trim(), 'Beratung')
    assert.equal(typeRow(2).textContent?.trim(), 'Workshop')
    assert.equal(renameInput('Typnamen bearbeiten'), null, 'rows start as labels')
  })

  it('clicking a row opens an inline rename input, focused and selected', async () => {
    stubFetch()
    await mountPanel()

    await result!.act(() => typeRow(1).click())

    let input = renameInput('Typnamen bearbeiten')
    assert.ok(input, 'rename input appears')
    assert.equal(input!.value, 'Beratung', 'prefilled with the current title')
    assert.equal(document.activeElement, input, 'the entry focuses it for immediate typing')
  })

  it('exposes a resting row as a keyboard button and drops the role while editing', async () => {
    stubFetch()
    await mountPanel()

    let row = typeRow(1)
    assert.equal(row.getAttribute('role'), 'button')
    assert.equal(row.tabIndex, 0)
    assert.equal(row.getAttribute('aria-label'), 'Beratung bearbeiten')

    row.focus()
    await result!.act(() => {
      row.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
      )
    })

    let input = renameInput('Typnamen bearbeiten')
    assert.ok(input, 'Enter opens the inline rename input')
    assert.equal(document.activeElement, input, 'the rename input takes focus')

    // The editing row contains a text input, so it must stop claiming button
    // semantics while the editor is open.
    let editingRow = typeRow(1)
    assert.equal(editingRow.getAttribute('role'), null, 'no role="button" around the input')
    assert.equal(editingRow.getAttribute('tabindex'), null, 'the editing row leaves the tab order')
  })

  it('activates a row with Space', async () => {
    stubFetch()
    await mountPanel()

    let row = typeRow(2)
    row.focus()
    await result!.act(() => {
      row.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }))
      row.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true, cancelable: true }))
    })

    let input = renameInput('Typnamen bearbeiten')
    assert.ok(input, 'Space opens the inline rename input')
    assert.equal(document.activeElement, input)
  })

  it('Enter commits a renamed title via PATCH with the csrf header', async () => {
    stubFetch()
    await mountPanel()

    await result!.act(() => typeRow(1).click())
    let input = renameInput('Typnamen bearbeiten') as HTMLInputElement
    input.value = 'Termine'

    await result!.act(() => key(input, 'Enter'))
    assert.equal(renameInput('Typnamen bearbeiten'), null, 'editing closed on commit')

    await waitForTaskState(() => calls.length === 1, 'the PATCH request')
    assert.deepEqual(
      calls.map((c) => [c.method, c.url]),
      [['PATCH', '/admin/appointment-types/1']],
    )
    assert.equal(calls[0]!.body, JSON.stringify({ title: 'Termine' }))
    assert.equal(calls[0]!.headers['X-Csrf-Token'], 'csrf-panel')
  })

  it('committing an unchanged title saves nothing', async () => {
    stubFetch()
    await mountPanel()

    await result!.act(() => typeRow(2).click())
    let input = renameInput('Typnamen bearbeiten') as HTMLInputElement
    await result!.act(() => key(input, 'Enter'))

    assert.deepEqual(calls, [])
    assert.equal(typeRow(2).textContent?.trim(), 'Workshop')
  })

  it('Escape cancels the rename without a request', async () => {
    stubFetch()
    await mountPanel()

    await result!.act(() => typeRow(1).click())
    let input = renameInput('Typnamen bearbeiten') as HTMLInputElement
    input.value = 'sollte verworfen werden'
    await result!.act(() => key(input, 'Escape'))

    assert.deepEqual(calls, [])
    assert.equal(typeRow(1).textContent?.trim(), 'Beratung', 'old label restored')
  })

  it('blur commits the rename (Enter not required)', async () => {
    stubFetch()
    await mountPanel()

    await result!.act(() => typeRow(1).click())
    let input = renameInput('Typnamen bearbeiten') as HTMLInputElement
    input.value = 'Blur gespeichert'
    await result!.act(() => input.blur())

    await waitForTaskState(() => calls.length === 1, 'the blur PATCH request')
    assert.equal(calls.length, 1)
    assert.equal(calls[0]!.method, 'PATCH')
  })

  it('the add button opens a focused add input; Enter POSTs the new type', async () => {
    stubFetch()
    await mountPanel()

    await result!.act(() => addButton().click())
    let input = renameInput('Neuer Typname')
    assert.ok(input, 'add row appears')
    assert.equal(document.activeElement, input)

    input!.value = '  Notfall  '
    await result!.act(() => key(input!, 'Enter'))
    assert.equal(renameInput('Neuer Typname'), null, 'add row closed after commit')

    await waitForTaskState(() => calls.length === 1, 'the POST request')
    assert.deepEqual(
      calls.map((c) => [c.method, c.url]),
      [['POST', '/admin/appointment-types']],
    )
    assert.equal(calls[0]!.body, JSON.stringify({ title: 'Notfall' }), 'title is trimmed')
  })

  it('an empty add is cancelled silently', async () => {
    stubFetch()
    await mountPanel()

    await result!.act(() => addButton().click())
    let input = renameInput('Neuer Typname') as HTMLInputElement
    await result!.act(() => key(input, 'Enter'))

    assert.deepEqual(calls, [], 'nothing to add, nothing sent')
    assert.equal(renameInput('Neuer Typname'), null, 'the empty add row closes itself')
  })

  it('Escape closes the add row', async () => {
    stubFetch()
    await mountPanel()

    await result!.act(() => addButton().click())
    await result!.act(() => key(renameInput('Neuer Typname') as HTMLInputElement, 'Escape'))

    assert.equal(renameInput('Neuer Typname'), null)
    assert.ok(addButton(), 'the add button is back')
  })

  it('a successful save reloads the frame exactly once', async () => {
    stubFetch()
    await mountPanel()

    await result!.act(() => typeRow(1).click())
    let input = renameInput('Typnamen bearbeiten') as HTMLInputElement
    input.value = 'Frisch'
    await result!.act(() => key(input, 'Enter'))

    await waitForTaskState(() => reloads === 1, 'the frame reload')
    assert.equal(reloads, 1, 'the panel asks its frame to reload after the write')
  })

  it('a failing save does not reload the frame', async () => {
    stubFetch(500)
    await mountPanel()

    await result!.act(() => typeRow(1).click())
    let input = renameInput('Typnamen bearbeiten') as HTMLInputElement
    input.value = 'Kaputt'
    await result!.act(() => key(input, 'Enter'))

    await waitForTaskState(() => calls.length === 1, 'the failing PATCH request')
    assert.equal(reloads, 0)
  })

  it('pointerdown arms the shared drag store, pointerup clears it', async () => {
    stubFetch()
    await mountPanel()

    typeRow(2).dispatchEvent(new PointerEvent('pointerdown', { button: 0, bubbles: true }))
    assert.deepEqual(getTypeDragState(), { active: true, typeId: 2, title: 'Workshop' })

    typeRow(2).dispatchEvent(new PointerEvent('pointerup', { button: 0, bubbles: true }))
    assert.equal(getTypeDragState(), null, 'the panel clears the arm if the grid never consumed it')
  })

  it('right-click pointerdown does not arm a drag', async () => {
    stubFetch()
    await mountPanel()

    typeRow(1).dispatchEvent(new PointerEvent('pointerdown', { button: 2, bubbles: true }))
    assert.equal(getTypeDragState(), null)
  })

  it('drag arming is blocked while adding a type', async () => {
    stubFetch()
    await mountPanel()

    await result!.act(() => addButton().click())
    typeRow(1).dispatchEvent(new PointerEvent('pointerdown', { button: 0, bubbles: true }))

    assert.equal(getTypeDragState(), null, 'no drag while the add row is open')
  })

  it('one editor at a time: a row click while adding does not open rename', async () => {
    stubFetch()
    await mountPanel()

    await result!.act(() => addButton().click())
    await result!.act(() => typeRow(1).click())

    assert.equal(renameInput('Typnamen bearbeiten'), null, 'rename blocked during add')
    assert.ok(renameInput('Neuer Typname'), 'the add row stays open')
  })

  it('deletes a type through the shared styled dialog when one is mounted', async () => {
    stubFetch()
    await mountPanel()
    confirmResult = render(<ConfirmDelete />)
    await confirmResult.act(() => undefined)

    let asked: string[] = []
    window.confirm = ((message?: string) => {
      asked.push(message ?? '')
      return true
    }) as typeof window.confirm

    typeRow(1).dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: 10,
        clientY: 10,
      }),
    )
    let menuList = document.querySelector('[role="menu"]')
    assert.ok(menuList, 'the context menu renders')
    menuList!.dispatchEvent(
      new MenuSelectEvent({
        id: 'delete',
        label: 'delete',
        name: 'delete',
        type: 'item',
        value: null,
      }),
    )

    await waitForTaskState(
      () => document.querySelector('[data-confirm-dialog]') !== null,
      'the styled confirm dialog opens',
    )
    assert.deepEqual(asked, [], 'the native prompt is not used')
    assert.ok(
      document
        .querySelector('[data-confirm-dialog]')!
        .textContent?.includes('"Beratung" wirklich löschen?'),
      'the dialog names the type',
    )

    let accept = document.querySelector<HTMLButtonElement>('[data-confirm-accept]')!
    await confirmResult.act(() => accept.click())

    await waitForTaskState(
      () =>
        calls.some((call) => call.method === 'DELETE' && call.url === '/admin/appointment-types/1'),
      'the DELETE request after confirmation',
    )
    await waitForTaskState(() => reloads === 1, 'the frame reload after the delete')
  })
})
