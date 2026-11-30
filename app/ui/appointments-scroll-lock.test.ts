import { describe, it, afterEach } from 'remix/test'
import * as assert from 'remix/assert'
import { type Handle } from 'remix/component'

import { AppointmentsScrollLock } from './appointments-scroll-lock.browser.tsx'

type CapturedEvent = {
  event: string
  handler: Function
  options?: { signal?: AbortSignal } | undefined
}

class FakeStyleSheet {
  cssText = ''
  replaceSync(text: string) {
    this.cssText = text
  }
}

describe('AppointmentsScrollLock', () => {
  let originalDocument: typeof globalThis.document
  let originalLocation: typeof globalThis.location
  let originalAddEventListener: typeof globalThis.addEventListener
  let documentElementStyle: Record<string, string>
  let capturedEvents: Array<CapturedEvent>
  let adoptedStyleSheets: FakeStyleSheet[] | null = null
  let scrollX = 0
  let scrollY = 0
  let abortHandlers: Array<Function>

  function makeHandle(): Handle {
    abortHandlers = []
    return {
      signal: {
        addEventListener: (event: string, handler: Function) => {
          if (event === 'abort') abortHandlers.push(handler)
        },
      },
    } as unknown as Handle
  }

  function triggerAbort() {
    for (let h of abortHandlers) h()
    abortHandlers = []
  }

  function setupDom(search: string, setupOptions: { adoptedStyleSheets?: boolean } = {}) {
    originalDocument = globalThis.document
    originalLocation = globalThis.location
    originalAddEventListener = globalThis.addEventListener

    documentElementStyle = { overflow: '', scrollbarGutter: '' }
    capturedEvents = []
    adoptedStyleSheets = setupOptions.adoptedStyleSheets ? [] : null
    globalThis.location = { search } as unknown as typeof globalThis.location

    let view = {
      scrollX,
      scrollY,
      scrollTo: (x: number, y: number) => {
        scrollX = x
        scrollY = y
      },
      getComputedStyle: () => ({ scrollbarGutter: 'auto' }),
      innerWidth: 1024,
      CSSStyleSheet: FakeStyleSheet,
    }

    globalThis.document = {
      body: {},
      defaultView: view,
      documentElement: { style: documentElementStyle, clientWidth: 1000 },
      ...(adoptedStyleSheets ? { adoptedStyleSheets } : {}),
    } as unknown as typeof globalThis.document

    globalThis.addEventListener = ((
      event: string,
      handler: Function,
      options?: { signal?: AbortSignal },
    ) => {
      capturedEvents.push({ event, handler, options })
    }) as typeof globalThis.addEventListener
  }

  function restoreDom() {
    globalThis.document = originalDocument
    globalThis.location = originalLocation
    globalThis.addEventListener = originalAddEventListener
  }

  afterEach(() => {
    restoreDom()
  })

  it('exports AppointmentsScrollLock', () => {
    assert.ok(AppointmentsScrollLock)
  })

  it('locks scroll when URL has editing param', () => {
    setupDom('?editing=42')

    let handle = makeHandle()
    let initFn = AppointmentsScrollLock(handle)
    initFn()

    assert.equal(documentElementStyle.overflow, 'hidden')
  })

  it('locks scroll when URL has deleting param', () => {
    setupDom('?deleting=7')

    let handle = makeHandle()
    let initFn = AppointmentsScrollLock(handle)
    initFn()

    assert.equal(documentElementStyle.overflow, 'hidden')
  })

  it('locks scroll when URL has creating=true param', () => {
    setupDom('?creating=true')

    let handle = makeHandle()
    let initFn = AppointmentsScrollLock(handle)
    initFn()

    assert.equal(documentElementStyle.overflow, 'hidden')
  })

  it('does not lock scroll when no panel param is present', () => {
    setupDom('?sort=title&order=asc')

    let handle = makeHandle()
    let initFn = AppointmentsScrollLock(handle)
    initFn()

    assert.equal(documentElementStyle.overflow, '')
  })

  it('registers a popstate listener with abort signal', () => {
    setupDom('')

    let handle = makeHandle()
    let initFn = AppointmentsScrollLock(handle)
    initFn()

    let popstateCall = capturedEvents.find((c) => c.event === 'popstate')
    assert.ok(popstateCall, 'should register popstate listener')
    assert.ok(popstateCall!.options?.signal, 'should pass signal for auto-cleanup')
  })

  it('unlocks and relocks on popstate when panel state changes', () => {
    setupDom('')

    let handle = makeHandle()
    let initFn = AppointmentsScrollLock(handle)
    initFn()

    assert.equal(documentElementStyle.overflow, '')

    globalThis.location = { search: '?editing=1' } as unknown as typeof globalThis.location
    let popstateHandler = capturedEvents.find((c) => c.event === 'popstate')!
    popstateHandler.handler()

    assert.equal(
      documentElementStyle.overflow,
      'hidden',
      'should lock scroll on popstate with panel param',
    )

    globalThis.location = { search: '' } as unknown as typeof globalThis.location
    popstateHandler.handler()

    assert.equal(
      documentElementStyle.overflow,
      '',
      'should unlock scroll on popstate without panel param',
    )
  })

  it('initializes only once', () => {
    setupDom('?editing=1')

    let handle = makeHandle()
    let initFn = AppointmentsScrollLock(handle)
    initFn()

    documentElementStyle.overflow = ''
    initFn()

    assert.equal(documentElementStyle.overflow, '', 'second init should not re-lock')
  })

  it('unlocks scroll on abort (unmount)', () => {
    setupDom('?editing=1')

    let handle = makeHandle()
    let initFn = AppointmentsScrollLock(handle)
    initFn()

    assert.equal(documentElementStyle.overflow, 'hidden', 'should be locked after init')

    triggerAbort()

    assert.equal(documentElementStyle.overflow, '', 'should unlock scroll on abort')
  })

  it('uses a non-destructive adopted stylesheet when the document supports it', () => {
    setupDom('?editing=42', { adoptedStyleSheets: true })

    let handle = makeHandle()
    let initFn = AppointmentsScrollLock(handle)
    initFn()

    // lockScroll replaces the array, so re-read the document property instead
    // of the array passed into the fixture.
    let sheets = () =>
      (globalThis.document as unknown as { adoptedStyleSheets: FakeStyleSheet[] })
        .adoptedStyleSheets

    assert.equal(documentElementStyle.overflow, '', 'inline overflow is left untouched')
    assert.equal(sheets().length, 1, 'one lock sheet is adopted')
    assert.match(sheets()[0]!.cssText, /^@layer rmx \{/)
    assert.match(sheets()[0]!.cssText, /overflow: hidden !important/)
    assert.match(sheets()[0]!.cssText, /scrollbar-gutter: stable !important/)

    triggerAbort()

    assert.equal(sheets().length, 0, 'unlock removes the lock sheet')
    assert.equal(documentElementStyle.overflow, '', 'unlock leaves inline styles untouched')
  })
})
