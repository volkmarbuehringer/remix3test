import { afterEach, describe, it } from 'remix/test'
import * as assert from 'remix/assert'
import { render, type RenderResult } from 'remix/component/test'
import type { Handle, RemixNode } from 'remix/component'

import { ListsSidebarUndo } from './lists-sidebar-undo.browser.tsx'

// ---------------------------------------------------------------------------
// ListsSidebarUndo — post-render enhancement of the server-confirmed undo
// notice in the /lists sidebar.
// ---------------------------------------------------------------------------

const NOTICE_SELECTOR = '[data-undo-notice]'

interface RowFixture {
  id: number
  name?: string
}

function rowHtml({ id, name = `List ${id}` }: RowFixture): string {
  return `
    <div data-list-id="${id}">
      <a href="/lists?load=${id}"><span data-list-name>${name}</span></a>
      <button type="button" data-list-menu-button aria-expanded="false">⋯</button>
      <div data-list-menu>
        <form method="post" action="/lists/${id}/delete" data-undo-delete="">
          <button type="submit" data-list-delete-btn>Löschen</button>
        </form>
      </div>
    </div>
  `
}

function noticeHtml(id: number, message: string, timeoutMs: number): string {
  return `
    <div data-undo-notice data-undo-id="${id}" data-undo-timeout="${timeoutMs}">
      <span role="status">${message}</span>
      <form method="post" action="/lists/${id}/restore" data-undo-restore="${id}">
        <button type="submit" data-undo-action="">Rückgängig</button>
      </form>
      <span aria-hidden="true" data-undo-progress=""></span>
    </div>
  `
}

function fixtureHtml(options: {
  rows?: RowFixture[]
  notice?: { id: number; message: string; timeoutMs: number } | undefined
}): string {
  let { rows = [{ id: 1 }, { id: 2 }], notice } = options
  return `
    <aside id="sidebar-shell-nav">
      <nav data-undo-focus-region="true" tabindex="-1">
        ${notice ? noticeHtml(notice.id, notice.message, notice.timeoutMs) : ''}
        ${rows.map((row) => rowHtml(row)).join('')}
      </nav>
    </aside>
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
    rows?: RowFixture[]
    notice?: { id: number; message: string; timeoutMs: number } | undefined
  } = {},
): Mounted {
  let host = document.createElement('div')
  host.innerHTML = fixtureHtml(options)
  document.body.append(host)

  let frame = new EventTarget()
  let controller = new AbortController()
  let delayUpdate = false
  let resultRef: RenderResult | null = null
  let inner: (() => RemixNode) | null = null

  let handle = {
    frame,
    props: {},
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
  } as unknown as Handle<{}>

  inner = ListsSidebarUndo(handle) as unknown as () => RemixNode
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

function noticeOf(host: HTMLElement): HTMLElement | null {
  return host.querySelector<HTMLElement>(NOTICE_SELECTOR)
}

function undoButtonOf(host: HTMLElement): HTMLButtonElement {
  let button = host.querySelector<HTMLButtonElement>('[data-undo-action]')
  assert.ok(button)
  return button
}

function rowLinkOf(host: HTMLElement, id: number): HTMLAnchorElement {
  let link = host.querySelector<HTMLAnchorElement>(`[data-list-id="${id}"] a[href]`)
  assert.ok(link)
  return link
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
): HTMLElement {
  let host = mountedValue.host
  host.querySelector(`[data-list-id="${options.id}"]`)?.remove()
  let template = document.createElement('template')
  template.innerHTML = noticeHtml(options.id, options.message, options.timeoutMs ?? 80)
  let notice = template.content.firstElementChild as HTMLElement
  host.querySelector('nav')!.prepend(notice)
  return notice
}

describe('ListsSidebarUndo', () => {
  it('hydrates the hidden host and marks itself ready', () => {
    let mountedValue = mount()
    let marker = mountedValue.result.container.querySelector('[data-lists-sidebar-undo-ready]')
    assert.ok(marker, 'the entry should mount its hidden host')
    assert.equal(marker!.getAttribute('data-lists-sidebar-undo-ready'), 'true')
  })

  it('focuses a server-rendered notice on hydration and moves focus to the sidebar on expiry', async () => {
    let mountedValue = mount({
      rows: [{ id: 2 }],
      notice: { id: 1, message: 'Liste „List 1“ entfernt.', timeoutMs: 80 },
    })
    let host = mountedValue.host

    assert.equal(document.activeElement, undoButtonOf(host), 'focus moves to Undo')
    assert.ok(noticeOf(host), 'the server-rendered notice stays present')

    await waitFor(() => noticeOf(host) === null, 'notice expiry')
    assert.equal(
      document.activeElement,
      regionOf(host),
      'expiry moves focus to the sidebar region when it was inside the notice',
    )
  })

  it('pauses the countdown while hovered and restarts the full window on leave', async () => {
    let mountedValue = mount({
      rows: [{ id: 2 }],
      notice: { id: 1, message: 'Liste „List 1“ entfernt.', timeoutMs: 80 },
    })
    let host = mountedValue.host
    let notice = noticeOf(host)!

    notice.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }))
    assert.equal(document.activeElement, undoButtonOf(host))
    await wait(150)
    assert.ok(noticeOf(host), 'hover pauses the countdown')

    notice.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }))
    await waitFor(() => noticeOf(host) === null, 'notice expiry after pointer leave')
  })

  it('pauses for keyboard focus until focus leaves', async () => {
    let mountedValue = mount({ rows: [{ id: 1 }] })
    let host = mountedValue.host

    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
    let notice = serverNoticeResponse(mountedValue, {
      id: 1,
      message: 'Liste „List 1“ entfernt.',
      timeoutMs: 80,
    })
    await waitFor(() => document.activeElement === undoButtonOf(host), 'focus to Undo')

    await wait(150)
    assert.ok(notice.isConnected, 'keyboard focus inside the notice pauses the countdown')

    let outside = host.querySelector<HTMLButtonElement>('[data-outside]')!
    outside.focus()
    await waitFor(() => noticeOf(host) === null, 'notice expiry after focus leaves')
    assert.equal(document.activeElement, outside, 'unrelated focus is not stolen on expiry')
  })

  it('does not pause on touch hover', async () => {
    let mountedValue = mount({
      rows: [{ id: 2 }],
      notice: { id: 2, message: 'Liste „List 2“ entfernt.', timeoutMs: 80 },
    })
    mountedValue.host
      .querySelector(NOTICE_SELECTOR)!
      .dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'touch' }))
    await waitFor(() => noticeOf(mountedValue.host) === null, 'notice expiry with touch hover')
  })

  it('focuses Undo once the delete response renders the server notice', () => {
    let mountedValue = mount({ rows: [{ id: 1, name: 'List one' }] })
    let host = mountedValue.host
    let deleteForm = host.querySelector<HTMLFormElement>('form[data-undo-delete]')!

    dispatchNavigation(deleteForm)
    serverNoticeResponse(mountedValue, { id: 1, message: 'Liste „List one“ entfernt.' })
    mountedValue.frame.dispatchEvent(new Event('reloadComplete'))

    assert.equal(document.activeElement, undoButtonOf(host), 'focus lands on the Undo button')
  })

  it('falls back to the list id in the /lists/:id/delete action', () => {
    let mountedValue = mount({ rows: [] })
    let host = mountedValue.host
    let form = document.createElement('form')
    form.setAttribute('method', 'post')
    form.setAttribute('action', '/lists/7/delete')
    form.setAttribute('data-undo-delete', '')
    form.innerHTML = '<button type="submit">Löschen</button>'
    host.append(form)

    dispatchNavigation(form)
    serverNoticeResponse(mountedValue, { id: 7, message: 'Liste „List 7“ entfernt.' })
    mountedValue.frame.dispatchEvent(new Event('reloadComplete'))

    assert.equal(document.activeElement, undoButtonOf(host), 'focus lands on the Undo button')
  })

  it('returns focus to the row trigger when delete fails and the row survives', () => {
    let mountedValue = mount({ rows: [{ id: 1, name: 'List one' }] })
    let host = mountedValue.host
    let deleteForm = host.querySelector<HTMLFormElement>('form[data-undo-delete]')!

    dispatchNavigation(deleteForm)
    mountedValue.frame.dispatchEvent(new Event('reloadComplete'))

    assert.equal(
      document.activeElement,
      host.querySelector('[data-list-id="1"] [data-list-menu-button]'),
      'a failed delete restores focus to the row menu trigger',
    )
  })

  it('returns focus to the restored row link after undo', () => {
    let mountedValue = mount({
      rows: [],
      notice: { id: 1, message: 'Liste „List 1“ entfernt.', timeoutMs: 80 },
    })
    let host = mountedValue.host
    let restoreForm = host.querySelector<HTMLFormElement>('form[data-undo-restore]')!

    dispatchNavigation(restoreForm)
    noticeOf(host)?.remove()
    let template = document.createElement('template')
    template.innerHTML = rowHtml({ id: 1, name: 'List 1' })
    host.querySelector('nav')!.append(template.content.firstElementChild!)
    mountedValue.frame.dispatchEvent(new Event('reloadComplete'))

    assert.equal(
      document.activeElement,
      rowLinkOf(host, 1),
      'undo returns focus to the restored row link',
    )
  })

  it('cleans up timers on disposal without removing the server-owned notice', async () => {
    let mountedValue = mount({
      rows: [],
      notice: { id: 1, message: 'Liste „List 1“ entfernt.', timeoutMs: 60 },
    })
    let host = mountedValue.host
    mountedValue.stop()
    mounted = null

    await wait(140)
    assert.ok(
      host.querySelector(NOTICE_SELECTOR)?.isConnected,
      'disposing the entry must not remove the server-rendered notice',
    )
    host.remove()
  })
})
