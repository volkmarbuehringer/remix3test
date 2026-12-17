# Overlays and Dialogs: Native `<dialog>` and Shell Portal

**Consolidated:** 2026-12-17 from `native-dialog-drawer.md`, `shell-overlay-portal.md`.

**Source:** extracted 2026-11-09 from the nav-drawer migration (`app/ui/main-nav.tsx` → `app/ui/layout/nav-toggle.browser.tsx`); re-checked 2026-11-26. This reference now covers only surfaces that need the platform top layer (nav drawer, lists help/target picker). The shell confirmation modal moved to `@remix-run/ui/dialog` and is owned by `remix3 § Data > Forms & Mutations` → `references/remix-forms/delete-confirmation.md`.

**Context:** Replacing a hand-rolled drawer or modal — `is-open` state, Escape/backdrop listeners, `previousFocus` bookkeeping — with a native `<dialog>` opened by `showModal()`. The platform owns the top layer, background inertness, Escape (`cancel`), focus containment, and focus restore; the app keeps only the page scroll lock and the trigger's `aria-expanded`. Do not use this for confirmations that must share the vendor overlay/focus stack — use `@remix-run/ui/dialog` there.

## Problem

A naive migration keeps the old state machine and assumes the platform close is synchronous:

- The entry still mirrors `is-open` on the element and keeps a `previousFocus` variable even though `<dialog>` owns the open state and focus containment.
- `dialog.close()` fires `close` on a **later task**, so a click handler that only cleans up from the `close` event leaves `aria-expanded` and the page scroll lock stale until that task runs.
- `cancel` (Escape) fires **before** the platform closes; `close` fires after.
- Synthetic `keydown`/`cancel` events in browser tests do not run the dialog's default close action.
- Native focus restore targets the element focused before `showModal()`; a re-render can replace that trigger, dropping focus to `<body>` (WCAG 2.4.3).
- A re-render can replace the **open** dialog with a closed one; the old modal is gone and cannot emit `close`, so a scroll lock released only from the event leaks.
- An open top-layer dialog hidden by a breakpoint's `display: none` leaves the page inert with no visible way to close it.
- A modal retained for an exit animation is disconnected before `close()`, so the platform's focus restore no longer runs.

The result is a migration that removes the hand-rolled trap but adds stale state and flaky tests.

## Solution

### Drawer: keep only what the platform does not provide

Working seam: `app/ui/layout/nav-toggle.browser.tsx` (rendered by `app/ui/main-nav.tsx`). The entry adds the page scroll lock and `aria-expanded`; everything else is native. Listeners are delegated by id so a re-render replacing either node needs no rebinding, and `handle.signal` removes them.

```ts
export const NavToggle = clientEntry(
  import.meta.url + '#NavToggle',
  function NavToggleEntry(handle: Handle) {
    let unlockScroll: (() => void) | null = null

    function getDrawer(): HTMLDialogElement | null {
      let drawer = document.getElementById('nav-drawer')
      return drawer instanceof HTMLDialogElement ? drawer : null
    }

    function setExpanded(isOpen: boolean) {
      document.getElementById('nav-toggle')?.setAttribute('aria-expanded', String(isOpen))
    }

    function open() {
      let drawer = getDrawer()
      if (!drawer || drawer.open) return
      drawer.showModal()
      setExpanded(true)
      unlockScroll = lockScroll()
      document.getElementById('nav-close')?.focus()
    }

    function cleanup() {
      setExpanded(false)
      unlockScroll?.()
      unlockScroll = null
      // Focus the live node: native restore targets the pre-showModal trigger,
      // which a re-render may replace.
      document.getElementById('nav-toggle')?.focus()
    }

    function close() {
      let drawer = getDrawer()
      if (!drawer?.open) return
      drawer.close()
      // The platform queues `close`; clean up now so a close click unlocks
      // immediately. The dialog-event listener repeats this idempotently.
      cleanup()
    }

    function onDialogEvent(event: Event) {
      if (event.target instanceof Element && event.target.id === 'nav-drawer') cleanup()
    }

    if (typeof document !== 'undefined') {
      document.addEventListener(
        'click',
        (event) => {
          let target = event.target
          if (!(target instanceof Element)) return
          if (target.closest('#nav-toggle')) {
            let drawer = getDrawer()
            if (drawer) drawer.open ? close() : open()
          } else if (target.closest('#nav-drawer')) {
            // Backdrop, close button, and destination links all dismiss.
            close()
          }
        },
        { signal: handle.signal },
      )
      // Neither `cancel` (Escape) nor `close` bubbles, so both are observed in
      // the capture phase. `cancel` runs before the platform closes, so the
      // trigger and scroll lock do not lag; never preventDefault.
      for (let type of ['cancel', 'close'] as const) {
        document.addEventListener(type, onDialogEvent, {
          signal: handle.signal,
          capture: true,
        })
      }
    }

    return () => {
      if (typeof document === 'undefined') return null
      let drawer = getDrawer()
      let btn = document.getElementById('nav-toggle')
      // A re-render can replace the open dialog with a closed one; the old
      // modal cannot emit `close`, so release the lock here.
      if (unlockScroll && !drawer?.open) cleanup()
      if (!drawer || !btn) return null
      if (btn.getAttribute('data-nav-toggle-ready') !== 'true') {
        btn.setAttribute('data-nav-toggle-ready', 'true')
      }
      return null
    }
  },
)
```

Rules:

- **Do not `preventDefault()` on `cancel`** unless you need to veto dismissal. Use it only to release scroll lock/ARIA before the platform closes.
- **Do not rely on the `close` event for immediate state.** Call the same idempotent cleanup from your own `close()` path; the event listener repeats it.
- **Observe `cancel` and `close` in the capture phase** — neither bubbles.
- **Guard the re-render path**: release the scroll lock when the open dialog was replaced by a closed one (`unlockScroll && !drawer?.open`), or the page cannot scroll again until reload.
- **Focus the live trigger in cleanup**, not a captured `previousFocus` node.
- **Mark hydration readiness** with a `data-*-ready` attribute on the trigger; a click before listeners attach is a no-op, and e2e can wait for the marker.

### Keep an open modal visible at hide breakpoints

An open top-layer dialog hidden by `display: none` leaves the page inert with no visible way to close it:

```css
dialog[open] { display: flex; }
@media (min-width: 901px) {
  dialog { display: none !important; }
  dialog[open] { display: flex !important; }
}
```

Or close it from a `matchMedia` change listener.

### Test recipe

Working test: `app/ui/layout/nav-toggle.test.browser.tsx`. The shell confirmation dialog's test recipe lives with its vendor-dialog implementation in `references/remix-forms/delete-confirmation.md`.

- Assert `dialog.open` **and** `dialog.matches(':modal')` — `open` alone does not prove the top layer.
- Use `dialog.close()` for the platform-initiated path in browser/unit tests; synthetic `keydown` or `dispatchEvent(new Event('cancel'))` does not run the default close.
- Use a real `page.keyboard.press('Escape')` in an e2e test for the platform Escape mapping.
- Poll observable state after a platform close; do not assume the queued `close` event lands in one macrotask (it flakes under load):

```ts
async function waitForUnlock() {
  for (let i = 0; i < 200; i++) {
    if (getComputedStyle(document.documentElement).overflow !== 'hidden') return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error('scroll lock did not release')
}
```

- Cover the replaced-trigger case: replace the toggle while open, close, and assert focus lands on the live trigger.
- Cover the replaced-dialog case: replace the open `<dialog>` with a closed one, re-render, and assert the scroll lock released.
- If the scroll lock refcounts on a document-keyed `WeakMap` (`app/utils/scroll-lock.ts`), close through the entry in `afterEach` before removing the fixture; a stale count corrupts the next test's lock.
- The app lock uses a per-document adopted `@layer rmx { :root { overflow: hidden !important } }` stylesheet, matching the vendor dialog since #12260. Assert `getComputedStyle(document.documentElement).overflow`, never inline `style.overflow`: a reload can replace `<html>` attributes and the adopted sheet survives. A DOM-less fixture must re-read `document.adoptedStyleSheets` after lock/unlock because assignment replaces the array; documents without `adoptedStyleSheets` fall back to inline styles.

## When to Use

- Replacing a hand-rolled drawer/menu/modal with `<dialog>` + `showModal()`.
- Escape or backdrop dismissal suddenly needs manual code after the migration.
- `aria-expanded`, scroll lock, or focus restore lags or leaks after close.
- A re-render replaces the trigger or the open dialog and focus/scroll state breaks.
- Browser tests around close/focus/scroll lock pass locally but flake in the full suite.

---

## Shell overlay portal + imperative bridge host

**Extracted:** 2026-11-24
**Context:** Browser-only transient layers in a Remix 3 app whose pages scroll inside `app/ui/layout.tsx`'s `[data-page-scroller]` and swap through frames. Use when an imperative helper must reach a component-owned host and the UI must escape clipping, stacking, or a containing block.

### Problem

- A `position: fixed` overlay is trapped when an ancestor has `transform`, `filter`, or `backdrop-filter`. The sticky header's `backdrop-filter` was the nav-drawer regression (`app/actions/home/home-nav-responsive.test.e2e.ts`).
- The app's real scroll container is `app/ui/layout.tsx`'s `[data-page-scroller]` (`overflowY: auto`); content inside it is clipped and scrolls with the page.
- Frame swaps replace their own DOM; an overlay hosted inside a frame disappears on navigation.
- Independent client entries (grid + types panel) need one stack and one owner; appending a per-feature root to `document.body` duplicates roots and ordering.
- Imperative callers (`showToast`, `requestConfirm`) are plain modules, not components, so they cannot render a host.

### Solution

#### 1. One destination in the shell

`app/ui/document.tsx` renders the destination after the shell and outside every frame:

```tsx
{children}
<div id={APP_OVERLAY_ROOT_ID} />
```

After the shell keeps overlay content last in DOM/tab order and outside the named `app-header` / `app-sidebar` / `admin-lists-content` view-transition regions. The browser entry script lives in `<head>` (guide 04), so it is not a sibling after this root. Do not hide the element; it stays empty until a portal uses it.

#### 2. SSR-safe portal wrapper

`app/ui/overlay-root.tsx` owns the id and the wrapper:

```tsx
export const APP_OVERLAY_ROOT_ID = 'app-overlay-root'

export function getAppOverlayRoot(): HTMLElement | null {
  if (typeof document === 'undefined') return null
  return document.getElementById(APP_OVERLAY_ROOT_ID)
}

export function OverlayPortal(handle: Handle<{ children?: RemixNode }>) {
  return () => {
    let container = getAppOverlayRoot()
    let children = handle.props.children
    return container
      ? <Portal container={container}>{children}</Portal>
      : <Portal>{children}</Portal> // body fallback for isolated/test docs
  }
}
```

`Portal` is client-entry-only. It renders nothing during SSR, stays absent without a client-entry ancestor, requires a same-document `HTMLElement`, and changing `container` remounts the children. The fallback to `document.body` is `Portal`'s default and keeps tests and documents without the shell working.

#### 3. Imperative caller → document CustomEvent

Keep the public helper tiny and SSR-safe:

```ts
export const TOAST_EVENT = 'app:toast-request'

export function showToast(message: string, tone: ToastTone = 'error') {
  if (typeof document === 'undefined') return
  document.dispatchEvent(
    new CustomEvent<ToastRequest>(TOAST_EVENT, { detail: { message, tone } }),
  )
}
```

`requestConfirm` / `requestConfirmDecision` in `app/ui/confirm-delete.browser.tsx` are the precedent (`app:confirm-request`; cancelable event, `defaultPrevented` tells the caller whether a host took over). For awaiting variants return `null` when no host is mounted so headless paths can fall back.

#### 4. One shell host owns state and lifetime

Mount one `clientEntry` in `Document` next to `FlashAnnouncer` (`app/ui/toast-host.browser.tsx`), not per page or per frame. Subscribe in a `ref` on a hidden marker and set the ready attribute only after the listener is attached:

```tsx
<div
  data-toast-host=""
  mix={[
    css({ display: 'none' }),
    ref((element, signal) => {
      document.addEventListener(TOAST_EVENT, onToast, { signal })
      element.setAttribute('data-toast-host-ready', 'true')
    }),
  ]}
/>
```

The ref signal removes the listener on host disposal; `handle.signal` clears timers and `requestAnimationFrame` handles. `handle.queueTask` + `handle.signal` remains the default for ordinary document listeners; the hidden-marker ref variant is for a host that also needs a hydration-ready marker (same pattern as `app/actions/lists/public/lists-row-actions.tsx`).

Render the portal only when there is content:

```tsx
{toasts.length > 0 ? (
  <OverlayPortal>
    <div id="__toast-root">…</div>
  </OverlayPortal>
) : null}
```

That keeps `#app-overlay-root` empty on load and removes the viewport with the last item.

#### 5. Tests

- **Browser:** mount the host with `render()`, create `#app-overlay-root` **before** rendering, call the imperative API inside `act`, and assert the destination/parent, tone/role split, and fake-timer removal. Add a fallback test with no root (content lands in `body`).
- **Fake timers:** install before `showToast`; wrap `timers.advance()` in `act` so component updates flush before DOM assertions.
- **Theme tones:** browser-test documents do not run the shell's `Theme`; set `--rmx-*` variables on `document.documentElement` before asserting computed colours (same as `app/actions/lists/public/lists-editor-layout.test.browser.tsx`).
- **E2E:** hidden ready markers are not “visible”; wait with `state: 'attached'`, then dispatch the bridge event and assert the viewport's parent is `#app-overlay-root`.
- **E2E (frame survival):** `app/ui/toast-frame-survival.test.e2e.ts` seeds the appointment weeks, waits for `[data-toast-host-ready]` with `state: 'attached'`, dispatches the bridge event, then clicks the next-week frame link. It counts `page.on('load')` and sets a `window` probe, proving the toast in `#app-overlay-root` survives a same-document frame swap rather than a document reload. Keep the click/date assertion inside the 3500 ms display window; do not extend production timings for the test.
- **Server mocks:** if a module imported by a server test can call the imperative API, a fake `document` must implement `dispatchEvent()`. A mock built for an older imperative DOM (`getElementById` / `createElement` / `body.appendChild`) throws `document.dispatchEvent is not a function`; `{ dispatchEvent: () => true }` models “no host mounted”. Same failure mode as the `requestConfirm` stub in `remix3 § Data` → `references/remix-forms/delete-confirmation.md`.

### Use / avoid

Use for browser-only transient layers that must escape clipping/stacking, survive frame swaps, or share one stack across independent client entries.

Do **not** use for:

- Modal or focus-contained UI — native `<dialog>` + `showModal()` owns the top layer, inertness, Escape, focus containment, and focus restore. `@remix-run/ui/dialog` has its own portal and focus stack; the shell-mounted `ConfirmDelete` uses that instead of `OverlayPortal`.
- Menus/popovers — `@remix-run/ui/menu` owns its own `menu.Portal` and focus boundaries; use `MenuList`, not `OverlayPortal`.
- SSR-visible / no-JS content, streamed frame HTML, or form controls that must submit with a form (form ownership follows the destination DOM).

`Portal` changes placement only; it adds no z-index, inertness, focus management, or event isolation.

### Gotchas

- Destination DOM decides event bubbling, form ownership, tab order, and inherited styles. Document-level delegation still works; an ancestor-scoped `closest()`/`querySelector()` from the source tree does not see portal content.
- A `position: fixed` child inside a transformed/`backdrop-filter` ancestor is positioned against that ancestor. The shell/body has neither, which is why the overlay root works.
- Resolve the container on each render; creating the root after the host renders leaves the host on the body fallback.
- Frame HTML patches exclude portal marker ranges (`excludePortalRanges`), so a frame update does not clobber them; a frame navigation that unmounts the client entry still disposes the portal.
- No host mounted → the event is dropped. Document that the imperative helper is a no-op in SSR/isolated tests.
- Vendor `menu.Portal`/`dialog.Portal` rely on the shell content wrapper's `isolation: isolate` (`app/ui/document.tsx`, `[data-app-content]`) so their small `--rmx-layer-order` z-index paints above the app's layers. `OverlayPortal` targets `#app-overlay-root`, which sits after that wrapper in `<body>`; keep both destinations outside the app's stacking context.
- Do not append a new per-feature root to `document.body`; extend this one.

### App seams

- `app/ui/overlay-root.tsx` — id, root resolver, `OverlayPortal`
- `app/ui/document.tsx` — destination + `ToastHost` mount
- `app/ui/toast.ts` / `app/ui/toast-host.browser.tsx` — event bridge + shell host
- `app/ui/confirm-delete.browser.tsx` — shell-mounted `ConfirmDelete` using `@remix-run/ui/dialog` + `requestConfirm` CustomEvent (not `OverlayPortal`)
- `app/ui/overlay-root.test.browser.tsx`, `app/ui/overlay-root.test.e2e.ts`
- `app/ui/toast.test.browser.tsx`, `app/ui/toast-host.test.e2e.ts`, `app/ui/toast-frame-survival.test.e2e.ts`
- `app/ui/appointment-grid-lib.test.ts` — partial document mock updated to `dispatchEvent`

### Related

- `remix3 § Data` → `references/remix-forms/delete-confirmation.md` — the same event bridge and fake-document gotcha for `requestConfirm`
- `remix3 § UI` → `references/remix3-client-entries/overlays-and-dialogs.md` — top-layer alternative
- `remix3 § UI` → `references/remix3-frame-cliententry/cliententry-dom-and-styling.md` — shell-owned persistent live region
- `remix3 § UI` → `references/remix3-rendering-ui/rendering-ui.md` — why the app keeps its own toast renderer
