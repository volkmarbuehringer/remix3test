import { afterEach, describe, it } from 'remix/test'
import * as assert from 'remix/assert'
import { render, type RenderResult } from 'remix/component/test'
import type { Handle, RemixNode } from 'remix/component'

import { AdminRowDeleteUndo } from './admin-row-delete-undo.browser.tsx'

// ---------------------------------------------------------------------------
// AdminRowDeleteUndo — post-render enhancement of server-confirmed undo rows.
//
// The grid submits DELETE immediately and the server renders `tr[data-undo-notice]`
// with its restore form. This entry only owns countdown, pause, focus, and
// cleanup. The test mounts a synthetic handle with a controllable frame
// EventTarget so reloadComplete can be simulated deterministically.
// ---------------------------------------------------------------------------

const NOTICE_SELECTOR = 'tr[data-undo-notice]'

interface RowFixture {
  id: number
  name?: string
}

function rowHtml({ id, name = `Row ${id}` }: RowFixture): string {
  return `
    <tr data-row-id="${id}">
      <td>${name}</td>
      <td>
        <form method="post" action="/admin/clients/${id}" data-delete-form="${id}" data-undo-delete>
          <button type="submit" aria-label="Löschen">Löschen</button>
        </form>
      </td>
    </tr>
  `
}

function noticeHtml(id: number, message: string, timeoutMs: number): string {
  return `
    <tr data-undo-notice data-undo-id="${id}" data-undo-timeout="${timeoutMs}">
      <td>
        <div>
          <span role="status">${message}</span>
          <form method="post" action="/admin/clients/${id}/restore" data-undo-restore="${id}">
            <button type="submit" data-undo-action="">Rückgängig</button>
          </form>
        </div>
        <span aria-hidden="true" data-undo-progress=""></span>
      </td>
    </tr>
  `
}

function fixtureHtml(options: {
  rows?: RowFixture[]
  notice?: { id: number; message: string; timeoutMs: number } | undefined
}): string {
  let { rows = [{ id: 1 }, { id: 2 }], notice } = options
  return `
    <div id="fixture-region" data-undo-focus-region="true" tabindex="-1">
      <table>
        <tbody>
          ${notice ? noticeHtml(notice.id, notice.message, notice.timeoutMs) : ''}
          ${rows.map((row) => rowHtml(row)).join('')}
        </tbody>
      </table>
    </div>
    <button type="button" data-outside>Outside</button>
  `
}

interface Mounted {
  host: HTMLElement
  frame: EventTarget
  result: RenderResult
  stop: () => void
  dispose: () => void
}

let mounted: Mounted | null = null

function mount(
  options: {
    timeoutMs?: number
    rows?: RowFixture[]
    notice?: { id: number; message: string; timeoutMs: number } | undefined
  } = {},
): Mounted {
  let host = document.createElement('div')
  host.innerHTML = fixtureHtml(options)
  document.body.append(host)

  let frame = new EventTarget()
  let controller = new AbortController()
  let props: { timeoutMs?: number } =
    options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }
  let delayUpdate = false
  let resultRef: RenderResult | null = null
  let inner: (() => RemixNode) | null = null

  let handle = {
    frame,
    props,
    signal: controller.signal,
    queueTask(task: () => void) {
      task()
    },
    update() {
      if (!resultRef) {
        delayUpdate = true
        return
      }
      resultRef.root.render(<div>{inner!()}</div>)
    },
  } as unknown as Handle<{ timeoutMs?: number }>

  inner = AdminRowDeleteUndo(handle) as unknown as () => RemixNode
  let result = render(<div>{inner()}</div>)
  resultRef = result
  if (delayUpdate) result.root.render(<div>{inner()}</div>)

  let mountedValue: Mounted = {
    host,
    frame,
    result,
    stop: () => {
      controller.abort()
      result.cleanup()
    },
    dispose: () => {
      controller.abort()
      result.cleanup()
      host.remove()
    },
  }
  mounted = mountedValue
  return mountedValue
}

afterEach(() => {
  mounted?.dispose()
  mounted = null
})

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitFor(predicate: () => boolean, label: string, timeoutMs = 3000): Promise<void> {
  let started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return
    await wait(10)
  }
  assert.fail(`${label} timed out`)
}

function noticeOf(host: HTMLElement): HTMLTableRowElement | null {
  return host.querySelector<HTMLTableRowElement>(NOTICE_SELECTOR)
}

function undoButtonOf(host: HTMLElement): HTMLButtonElement {
  let button = host.querySelector<HTMLButtonElement>('[data-undo-action]')
  assert.ok(button)
  return button
}

function deleteButtonOf(host: HTMLElement, id: number): HTMLButtonElement {
  let button = host.querySelector<HTMLButtonElement>(
    `tr[data-row-id="${id}"] form[data-undo-delete] button[type="submit"]`,
  )
  assert.ok(button)
  return button
}

function regionOf(host: HTMLElement): HTMLElement {
  let region = host.querySelector<HTMLElement>('[data-undo-focus-region]')
  assert.ok(region)
  return region
}

function dispatchNavigation(form: HTMLFormElement): void {
  form.dispatchEvent(
    Object.assign(new Event('rmx:navigation', { bubbles: true }), {
      element: form,
      finished: Promise.resolve(new AbortController().signal),
    }),
  )
}

function serverNoticeResponse(
  mountedValue: Mounted,
  options: { id: number; message: string; timeoutMs?: number },
): HTMLTableRowElement {
  let host = mountedValue.host
  host.querySelector(`tr[data-row-id="${options.id}"]`)?.remove()
  let tbody = host.querySelector('tbody')!
  let template = document.createElement('template')
  template.innerHTML = noticeHtml(options.id, options.message, options.timeoutMs ?? 80)
  let notice = template.content.firstElementChild as HTMLTableRowElement
  tbody.prepend(notice)
  return notice
}

describe('AdminRowDeleteUndo', () => {
  it('hydrates the hidden host and marks itself ready', () => {
    let mountedValue = mount()
    let marker = mountedValue.result.container.querySelector('[data-row-delete-undo-ready]')
    assert.ok(marker, 'the entry should mount its hidden host')
    assert.equal(marker!.getAttribute('data-row-delete-undo-ready'), 'true')
  })

  it('focuses a server-rendered notice on hydration and moves focus to the grid region on expiry', async () => {
    let mountedValue = mount({
      timeoutMs: 80,
      rows: [{ id: 2 }],
      notice: { id: 1, message: 'Kunde „Row 1“ entfernt.', timeoutMs: 80 },
    })
    let host = mountedValue.host
    assert.equal(document.activeElement, undoButtonOf(host), 'focus moves to Undo')
    assert.ok(noticeOf(host), 'the server-rendered notice stays present')

    await waitFor(() => noticeOf(host) === null, 'notice expiry')
    assert.equal(
      document.activeElement,
      regionOf(host),
      'expiry moves focus to the grid region when it was inside the notice',
    )
  })

  it('pauses the countdown while hovered and restarts the full window on leave', async () => {
    let mountedValue = mount({
      timeoutMs: 80,
      rows: [{ id: 2 }],
      notice: { id: 1, message: 'Kunde „Row 1“ entfernt.', timeoutMs: 80 },
    })
    let host = mountedValue.host
    let notice = noticeOf(host)!
    let undo = undoButtonOf(host)

    notice.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }))
    assert.equal(document.activeElement, undo)
    await wait(150)
    assert.ok(noticeOf(host), 'hover pauses the countdown')

    notice.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }))
    await waitFor(() => noticeOf(host) === null, 'notice expiry after pointer leave')
  })

  it('pauses for keyboard focus and keeps it paused until focus leaves', async () => {
    let mountedValue = mount({ timeoutMs: 80, rows: [{ id: 1 }] })
    let host = mountedValue.host

    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
    let notice = serverNoticeResponse(mountedValue, {
      id: 1,
      message: 'Kunde „Row 1“ entfernt.',
      timeoutMs: 80,
    })
    await waitFor(() => document.activeElement === undoButtonOf(host), 'focus to Undo')
    assert.ok(notice.isConnected)

    await wait(150)
    assert.ok(noticeOf(host), 'keyboard focus inside the notice pauses the countdown')

    let outside = host.querySelector<HTMLButtonElement>('[data-outside]')!
    outside.focus()
    await waitFor(() => noticeOf(host) === null, 'notice expiry after focus leaves')
    assert.equal(document.activeElement, outside, 'unrelated focus is not stolen on expiry')
  })

  it('does not pause on touch hover or programmatic pointer focus', async () => {
    let mountedValue = mount({
      timeoutMs: 80,
      rows: [{ id: 2 }],
      notice: { id: 1, message: 'Kunde „Row 1“ entfernt.', timeoutMs: 80 },
    })
    let host = mountedValue.host
    let notice = noticeOf(host)!
    notice.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'touch' }))
    assert.equal(document.activeElement, undoButtonOf(host))
    await waitFor(() => noticeOf(host) === null, 'notice expiry with pointer focus')
  })

  it('focuses Undo once the delete response renders the server notice', async () => {
    let mountedValue = mount({ timeoutMs: 80, rows: [{ id: 1, name: 'Row one' }] })
    let host = mountedValue.host
    let deleteForm = host.querySelector<HTMLFormElement>('form[data-undo-delete]')!

    dispatchNavigation(deleteForm)
    serverNoticeResponse(mountedValue, { id: 1, message: 'Kunde „Row one“ entfernt.' })
    mountedValue.frame.dispatchEvent(new Event('reloadComplete'))

    assert.equal(document.activeElement, undoButtonOf(host), 'focus lands on the Undo button')
  })

  it('falls back to the row id in an /admin/lists delete action', async () => {
    let mountedValue = mount({ timeoutMs: 80, rows: [] })
    let host = mountedValue.host
    let form = document.createElement('form')
    form.setAttribute('method', 'post')
    form.setAttribute('action', '/admin/lists/7')
    form.setAttribute('data-undo-delete', '')
    form.innerHTML = '<button type="submit" aria-label="Löschen">Löschen</button>'
    host.append(form)

    dispatchNavigation(form)
    serverNoticeResponse(mountedValue, { id: 7, message: 'Liste „Row 7“ entfernt.' })
    mountedValue.frame.dispatchEvent(new Event('reloadComplete'))

    assert.equal(document.activeElement, undoButtonOf(host), 'focus lands on the Undo button')
  })

  it('falls back to the row id in an /admin/messages delete action', async () => {
    let mountedValue = mount({ timeoutMs: 80, rows: [] })
    let host = mountedValue.host
    let form = document.createElement('form')
    form.setAttribute('method', 'post')
    form.setAttribute('action', '/admin/messages/7/delete')
    form.setAttribute('data-undo-delete', '')
    form.innerHTML = '<button type="submit" aria-label="Löschen">Löschen</button>'
    host.append(form)

    dispatchNavigation(form)
    serverNoticeResponse(mountedValue, {
      id: 7,
      message: 'Nachricht „Row 7“ von Admin User entfernt.',
    })
    mountedValue.frame.dispatchEvent(new Event('reloadComplete'))

    assert.equal(document.activeElement, undoButtonOf(host), 'focus lands on the Undo button')
  })

  it('returns focus to the delete button when delete fails and the row survives', async () => {
    let mountedValue = mount({ timeoutMs: 80, rows: [{ id: 1, name: 'Row one' }] })
    let host = mountedValue.host
    let deleteForm = host.querySelector<HTMLFormElement>('form[data-undo-delete]')!

    dispatchNavigation(deleteForm)
    mountedValue.frame.dispatchEvent(new Event('reloadComplete'))

    assert.equal(
      document.activeElement,
      deleteButtonOf(host, 1),
      'a failed delete restores focus to the row delete button',
    )
  })

  it('returns focus to the restored row delete button after undo', async () => {
    let mountedValue = mount({
      timeoutMs: 80,
      rows: [],
      notice: { id: 1, message: 'Kunde „Row 1“ entfernt.', timeoutMs: 80 },
    })
    let host = mountedValue.host
    let restoreForm = host.querySelector<HTMLFormElement>('form[data-undo-restore]')!

    dispatchNavigation(restoreForm)
    noticeOf(host)?.remove()
    let tbody = host.querySelector('tbody')!
    let template = document.createElement('template')
    template.innerHTML = rowHtml({ id: 1, name: 'Row 1' })
    tbody.append(template.content.firstElementChild!)
    mountedValue.frame.dispatchEvent(new Event('reloadComplete'))

    assert.equal(
      document.activeElement,
      deleteButtonOf(host, 1),
      'undo returns focus to the restored row delete button',
    )
  })

  it('cleans up timers on disposal without removing the server-owned notice', async () => {
    let mountedValue = mount({
      timeoutMs: 60,
      rows: [],
      notice: { id: 1, message: 'Kunde „Row 1“ entfernt.', timeoutMs: 60 },
    })
    let host = mountedValue.host
    mountedValue.stop()
    mounted = null

    await wait(140)
    assert.ok(
      host.querySelector(NOTICE_SELECTOR)?.isConnected,
      'disposing the entry must not remove the server-rendered row',
    )
    host.remove()
  })
})
