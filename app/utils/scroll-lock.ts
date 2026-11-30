type ScrollLockState = {
  count: number
  stylesheet: CSSStyleSheet | null
  documentOverflow: string
  documentScrollbarGutter: string
  scrollX: number
  scrollY: number
}

const scrollLocks = new WeakMap<Document, ScrollLockState>()

/**
 * Lock page scrolling with a per-document adopted stylesheet, matching the
 * vendor dialog/menu lock (`@remix-run/ui` `lib/scroll-lock.ts` since #12260).
 * Replacing `<html>` attributes during a reload cannot unlock the page, and
 * the app never overwrites inline styles owned by other code. Documents
 * without `adoptedStyleSheets` (the DOM-less unit fixture) fall back to the
 * previous inline-style behavior.
 */
export function lockScroll(targetDocument: Document | undefined = globalThis.document): () => void {
  if (!targetDocument?.body || !targetDocument.defaultView) {
    return () => {}
  }

  let document = targetDocument
  let documentElement = document.documentElement
  let view = document.defaultView!
  let state = scrollLocks.get(document)

  if (!state) {
    let scrollX = view.scrollX
    let scrollY = view.scrollY
    let scrollbarWidth =
      documentElement.clientWidth > 0
        ? Math.max(view.innerWidth - documentElement.clientWidth, 0)
        : 0
    let computedScrollbarGutter = view.getComputedStyle(documentElement).scrollbarGutter
    let needsStableGutter = scrollbarWidth > 0 && computedScrollbarGutter === 'auto'
    let documentOverflow = documentElement.style.overflow
    let documentScrollbarGutter = documentElement.style.scrollbarGutter
    let stylesheet: CSSStyleSheet | null = null

    if (typeof view.CSSStyleSheet === 'function' && 'adoptedStyleSheets' in document) {
      stylesheet = new view.CSSStyleSheet()
      stylesheet.replaceSync(
        `@layer rmx { :root { overflow: hidden !important;${
          needsStableGutter ? ' scrollbar-gutter: stable !important;' : ''
        } } }`,
      )
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, stylesheet]
    } else {
      documentElement.style.overflow = 'hidden'
      if (needsStableGutter) {
        documentElement.style.scrollbarGutter = 'stable'
      }
    }

    state = {
      count: 0,
      stylesheet,
      documentOverflow,
      documentScrollbarGutter,
      scrollX,
      scrollY,
    }

    scrollLocks.set(document, state)
  }

  state.count++

  let unlocked = false

  return () => {
    if (unlocked) {
      return
    }

    unlocked = true

    let currentState = scrollLocks.get(document)
    if (!currentState) {
      return
    }

    currentState.count--
    if (currentState.count > 0) {
      return
    }

    scrollLocks.delete(document)

    if (currentState.stylesheet) {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
        (stylesheet) => stylesheet !== currentState.stylesheet,
      )
    } else {
      documentElement.style.overflow = currentState.documentOverflow
      documentElement.style.scrollbarGutter = currentState.documentScrollbarGutter
    }

    view.scrollTo(currentState.scrollX, currentState.scrollY)
  }
}
