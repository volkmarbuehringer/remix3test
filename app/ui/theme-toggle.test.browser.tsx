import { afterEach, describe, it } from 'remix/test'
import * as assert from 'remix/assert'
import type { Handle, RemixNode } from 'remix/component'
import { render } from 'remix/component/test'

import { ThemeToggle } from './theme-toggle.browser.tsx'

// ---------------------------------------------------------------------------
// ThemeToggle — dark/light switcher state propagation.
//
// The toggle button is component-owned DOM: the click handler is bound via
// on('click') to the rendered button, so each test can render its own toggle
// and cleanup() removes the listener with it. The entry flips data-theme on
// <html> and mirrors the choice into localStorage (no-flash inline script on
// next load) and a `theme` cookie (the server reads it for the first paint).
//
// The flip runs inside document.startViewTransition when it exists. Tests stub
// that API so both paths are deterministic: the no-VT fallback is synchronous,
// the VT path can record the callback, and reduced motion must bypass it.
// ---------------------------------------------------------------------------

type ViewTransitionDocument = Document & {
  startViewTransition?: (update: () => void) => unknown
}

let cleanup: (() => void) | null = null
let fixture: HTMLElement | null = null
let restoreViewTransition: (() => void) | null = null
let restoreMatchMedia: (() => void) | null = null

function mountToggle(): HTMLElement {
  let result = render(<ThemeToggle />)
  cleanup = result.cleanup
  let btn = result.$('#theme-toggle') as HTMLElement
  return btn
}

function installViewTransition(impl: ((update: () => void) => unknown) | undefined): void {
  let doc = document as ViewTransitionDocument
  let hadOwn = Object.prototype.hasOwnProperty.call(doc, 'startViewTransition')
  let original = doc.startViewTransition
  Object.defineProperty(doc, 'startViewTransition', {
    configurable: true,
    writable: true,
    value: impl,
  })
  restoreViewTransition = () => {
    if (hadOwn) {
      Object.defineProperty(doc, 'startViewTransition', {
        configurable: true,
        writable: true,
        value: original,
      })
    } else {
      Reflect.deleteProperty(doc, 'startViewTransition')
    }
  }
}

function stubReducedMotion(reduce: boolean): void {
  let original = window.matchMedia
  window.matchMedia = ((query: string) => ({
    matches: reduce && query.includes('prefers-reduced-motion'),
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
  restoreMatchMedia = () => {
    window.matchMedia = original
  }
}

function resetThemeState() {
  document.documentElement.removeAttribute('data-theme')
  localStorage.removeItem('theme')
  document.cookie = 'theme=; max-age=0; path=/'
  restoreViewTransition?.()
  restoreViewTransition = null
  restoreMatchMedia?.()
  restoreMatchMedia = null
}

afterEach(() => {
  cleanup?.()
  cleanup = null
  fixture?.remove()
  fixture = null
  resetThemeState()
})

describe('ThemeToggle', () => {
  it('switches to dark without VT support: data-theme, localStorage, and cookie updated', () => {
    resetThemeState()
    installViewTransition(undefined)
    let btn = mountToggle()

    btn.click()

    assert.equal(document.documentElement.getAttribute('data-theme'), 'dark')
    assert.equal(localStorage.getItem('theme'), 'dark')
    assert.ok(document.cookie.includes('theme=dark'), 'cookie carries the choice for SSR')
  })

  it('runs the flip inside startViewTransition when the platform supports it', () => {
    resetThemeState()
    let calls = 0
    let updates: Array<() => void> = []
    installViewTransition((update) => {
      calls++
      updates.push(update)
      return { finished: Promise.resolve() }
    })
    let btn = mountToggle()

    btn.click()

    assert.equal(calls, 1, 'the toggle should start one view transition')
    assert.equal(
      document.documentElement.hasAttribute('data-theme'),
      false,
      'the theme is not flipped before the transition update callback runs',
    )

    updates[0]!()

    assert.equal(document.documentElement.getAttribute('data-theme'), 'dark')
    assert.equal(localStorage.getItem('theme'), 'dark')
    assert.ok(document.cookie.includes('theme=dark'))
  })

  it('skips the view transition under prefers-reduced-motion', () => {
    resetThemeState()
    stubReducedMotion(true)
    let calls = 0
    installViewTransition(() => {
      calls++
      return { finished: Promise.resolve() }
    })
    let btn = mountToggle()

    btn.click()

    assert.equal(calls, 0, 'reduced motion must not start a view transition')
    assert.equal(document.documentElement.getAttribute('data-theme'), 'dark')
    assert.equal(localStorage.getItem('theme'), 'dark')
  })

  it('still flips when startViewTransition throws', () => {
    resetThemeState()
    installViewTransition(() => {
      throw new Error('view transition unavailable')
    })
    let btn = mountToggle()

    btn.click()

    assert.equal(document.documentElement.getAttribute('data-theme'), 'dark')
    assert.equal(localStorage.getItem('theme'), 'dark')
  })

  it('absorbs a skipped transition rejection when toggled mid-transition', async (t) => {
    resetThemeState()
    let rejections: unknown[] = []
    let onRejection = (event: PromiseRejectionEvent) => {
      event.preventDefault()
      rejections.push(event.reason)
    }
    window.addEventListener('unhandledrejection', onRejection)
    t.after(() => window.removeEventListener('unhandledrejection', onRejection))
    let abort = new DOMException('Transition was skipped', 'AbortError')
    installViewTransition((update) => {
      update()
      return {
        ready: Promise.reject(abort),
        finished: Promise.reject(abort),
      }
    })
    let btn = mountToggle()

    btn.click()
    await new Promise((resolve) => setTimeout(resolve, 20))

    assert.deepEqual(rejections, [], 'a skipped transition must not leak unhandled rejections')
    assert.equal(document.documentElement.getAttribute('data-theme'), 'dark')
  })

  it('leaves the system-theme listener and state untouched when its queued setup runs after disposal', () => {
    resetThemeState()
    let controller = new AbortController()
    let queuedTasks: Array<() => void> = []
    let updates = 0
    let mediaListenerAdds = 0
    let originalMatchMedia = window.matchMedia
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {
        mediaListenerAdds++
      },
      removeEventListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia

    let handle = {
      props: {},
      signal: controller.signal,
      queueTask: (task: () => void) => {
        queuedTasks.push(task)
      },
      update: () => {
        updates++
      },
      frame: new EventTarget(),
      frames: new Map(),
    } as unknown as Handle
    // Call the component factory with the synthetic handle so the queued
    // browser-only setup can be deferred past disposal (guide 05 §"DOM work
    // with ref and queueTask").
    let renderToggle = ThemeToggle(handle) as unknown as () => RemixNode
    let result = render(<div>{renderToggle()}</div>)
    try {
      controller.abort()
      let task = queuedTasks.pop()
      task?.()

      assert.equal(updates, 0, 'a disposed entry must not call handle.update()')
      assert.equal(mediaListenerAdds, 0, 'a disposed entry must not attach matchMedia listeners')
    } finally {
      result.cleanup()
      window.matchMedia = originalMatchMedia
    }
  })

  it('switches back to light: explicit light attribute, storage and cookie say light', () => {
    resetThemeState()
    installViewTransition(undefined)
    document.documentElement.setAttribute('data-theme', 'dark')
    localStorage.setItem('theme', 'dark')
    let btn = mountToggle()

    btn.click()

    assert.equal(document.documentElement.getAttribute('data-theme'), 'light')
    assert.equal(localStorage.getItem('theme'), 'light')
    assert.ok(document.cookie.includes('theme=light'))
  })

  it('toggles on a click that lands on a child of the button (bubbles)', () => {
    resetThemeState()
    installViewTransition(undefined)
    let btn = mountToggle()
    let inner = document.createElement('span')
    btn.appendChild(inner)

    inner.click()

    assert.equal(document.documentElement.getAttribute('data-theme'), 'dark')
  })

  it('ignores clicks anywhere else', () => {
    resetThemeState()
    installViewTransition(undefined)
    mountToggle()
    let other = document.createElement('button')
    other.textContent = 'anderswo'
    document.body.appendChild(other)
    fixture = other

    other.click()

    assert.equal(document.documentElement.hasAttribute('data-theme'), false)
    assert.equal(localStorage.getItem('theme'), null)
  })

  it('shows the vendor tooltip on keyboard focus and keeps the German accessible name', async (t) => {
    resetThemeState()
    installViewTransition(undefined)
    let btn = mountToggle()

    assert.equal(btn.getAttribute('aria-label'), 'Dunkelmodus')
    assert.equal(btn.hasAttribute('title'), false, 'native title would double the tooltip')

    btn.focus()
    // The popup mounts lazily on first open.
    await t.waitFor(() => document.querySelector('[data-app-tooltip]') !== null)
    let popup = document.querySelector('[data-app-tooltip]') as HTMLElement
    await t.waitFor(() => popup.hasAttribute('data-open'))
    assert.equal(popup.textContent?.trim(), 'Dunkelmodus umschalten')
    assert.equal(popup.hasAttribute('data-open'), true, 'keyboard focus opens the tooltip')

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    // The exit transition keeps `data-open` until the fade finishes.
    await t.waitFor(() => popup.hasAttribute('data-open') === false)
    assert.equal(popup.hasAttribute('data-open'), false, 'Escape closes the tooltip')
  })

  it('exposes pressed state and switches the sun/moon glyph with the theme', async (t) => {
    resetThemeState()
    installViewTransition(undefined)
    let btn = mountToggle()

    await t.waitFor(() => btn.getAttribute('aria-pressed') === 'false')
    assert.equal(
      btn.querySelector('use')?.getAttribute('href'),
      '#rmx-glyph-sun',
      'light mode shows the sun glyph',
    )

    btn.click()
    await t.waitFor(() => btn.getAttribute('aria-pressed') === 'true')
    assert.equal(btn.querySelector('use')?.getAttribute('href'), '#rmx-glyph-moon')

    btn.click()
    await t.waitFor(() => btn.getAttribute('aria-pressed') === 'false')
    assert.equal(btn.querySelector('use')?.getAttribute('href'), '#rmx-glyph-sun')
  })

  it('cycles dark → light → dark with repeated clicks', () => {
    resetThemeState()
    installViewTransition(undefined)
    let btn = mountToggle()

    btn.click()
    btn.click()
    btn.click()

    assert.equal(document.documentElement.getAttribute('data-theme'), 'dark')
    assert.equal(localStorage.getItem('theme'), 'dark')
  })
})
