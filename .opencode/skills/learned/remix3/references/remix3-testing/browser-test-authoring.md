# Browser Test Authoring

Consolidated from: `cliententry-browser-tests.md`, `input-modality-and-hover-testing.md`, `portaled-overlay-and-icon-affordance-verification.md`. Each section keeps the original app seams and traps; vendor API detail stays in the installed guides and package READMEs.

## Browser-Testing clientEntry Enhancements

**Source:** consolidated from `remix3-cliententry-browser-test-stubs`, the document-scoped full-page pattern (session 2026-10-04), and the frame-event synthetic-handle pattern.  
**Extracted:** 2026-09-13 … 2026-10-04  
**Revalidated:** 2026-12-15 against preview release `v0.0.20261215-main-8c0f8106` / source `8c0f8106` (guide chapter 13 md5 `8af36435…`; app seams and `render`/`act`/`cleanup`/`t.mock` anchors re-checked; previous 2026-11-17 at `a5cc1ea2` with `@remix-run/test` 1.1.0 property/accessor mocks and #12306 navigation events).  
**Context:** Four shapes of `*.test.browser.tsx` coverage for a `clientEntry`: geometry/media-driven side effects, full-page document-scoped enhancers, frame-event state machines (`reloadStart`/`reloadComplete`), and navigation-event state machines (`rmx:navigation` + `event.finished`). The vendor guide `node_modules/remix/guides/13-testing.md` owns the generic `render`/`act`/`cleanup` API; this reference is the app delta.

### 1. Geometry and media stubs

`render(...)` mounts a component and `result.act(...)` flushes `handle.queueTask`, which is enough for event-driven entries. It is **not** enough when the side effect depends on browser geometry or media state:

- The entry only acts when `element.getBoundingClientRect().top < 0` (or similar), never true in a freshly mounted test container with no viewport-relative layout.
- The entry branches on `window.matchMedia('(max-width: 768px)')`, whose result depends on the Playwright project's viewport.
- The entry calls `scrollTo`/`scrollIntoView`, which a test container with no real layout scrolls nowhere.

Reading `element.scrollHeight`/`clientHeight`, or overriding `scrollTo`, also trips TypeScript: `scrollTo` is overloaded and read-only DOM getters resist plain assignment.

Build a controlled DOM fixture the entry will query, stub the geometry/measurement APIs it reads with `t.mock.getter`/`t.mock.setter` (accessors) or `t.mock.method` (methods) — automatically restored at test end — render, and flush with `result.act(() => {})`; then observe the side-effect call.

Reference implementation: `app/ui/appointments-new.test.browser.tsx` (`domRect`, `stubMatchMedia`, positive/negative fixture test). It covers:

- a panel whose `getBoundingClientRect().top < 0` (force a `DOMRect` stub),
- a scroll parent with forced `scrollHeight`/`clientHeight` (`t.mock.getter`),
- `scrollTo` replaced by a recording stub (`t.mock.method`),
- `matchMedia` stubbed per test and restored in `afterEach`.

For a delegated listener entry, drive the DOM event and flush with `act`:

```tsx
let result = render(<ResourceCards resources={resources} gridState={gridState} />)
await result.act(() => {})
let input = result.container.querySelector<HTMLInputElement>('[data-resource-search]')
if (!input) throw new Error('search input should render')

await result.act(() => {
  input.value = 'Raum'
  input.dispatchEvent(new Event('input', { bubbles: true }))
})
assert.equal(visibleCards(result.container).length, 2)
```

### 2. Full-page, document-scoped entries

Most full-page entries in this app are the opposite of the guide's self-contained component: the `clientEntry` renders only a hidden marker and does all its work in a `ref` callback that queries `document` and registers delegated listeners on `document`/`window` (e.g. `lists-sidebar-keyboard.tsx`, `lists-row-actions.tsx`). Three failure modes follow:

1. **Fixture placement** — a fixture appended to `result.container` is invisible to `document.querySelector`, so nothing happens and the test fails with a misleading "no effect".
2. **State bleed** — the entry writes `location.hash`/`history.replaceState` (ARIA tabs, deep links), so one test's hash deep-links the next test's mount.
3. **Fixture infidelity** — the fixture must mirror the server-rendered markup. `Glyph` renders only `xlink:href` (see `remix3 § UI > Theme Tokens`→ `references/remix3-theme-conformance/theme-conformance.md`), so a fixture with a plain `href` asserts a different attribute than the entry writes.

Build the fixture as real DOM appended to `document.body`, keep a handle to remove it, and assert against the fixture (not `result.container`).

```tsx
import { describe, it, beforeEach, afterEach } from 'remix/test'
import * as assert from 'remix/assert'
import { render } from 'remix/component/test'

import { ListsSidebarKeyboard } from './lists-sidebar-keyboard.tsx'

const ROWS_HTML = `
  <div data-list-id="1">
    <a href="/lists?load=1"><span data-list-name>Alpha</span></a>
  </div>
  <div data-list-id="2">
    <a href="/lists?load=2"><span data-list-name>Beta</span></a>
  </div>
`

let fixture: HTMLElement | null = null
let cleanup: (() => void) | null = null

function mount(html: string): HTMLElement {
  let host = document.createElement('div')
  host.innerHTML = html // mirror the server-rendered markup
  document.body.appendChild(host) // the entry queries document, not result.container
  fixture = host
  return host
}

beforeEach(() => {
  // Tab/deep-link code writes the hash via history.replaceState; clear it or the
  // next test mounts already deep-linked.
  history.replaceState(null, '', window.location.pathname + window.location.search)
})

afterEach(() => {
  cleanup?.() // dispose the render root
  cleanup = null
  fixture?.remove() // even when an assertion threw: document listeners persist
  fixture = null
})

describe('ListsSidebarKeyboard', () => {
  it('installs a roving tab stop on the row anchors', () => {
    let host = mount(ROWS_HTML)
    cleanup = render(<ListsSidebarKeyboard />).cleanup

    let first = host.querySelector('[data-list-id="1"] a[href]') as HTMLAnchorElement
    let second = host.querySelector('[data-list-id="2"] a[href]') as HTMLAnchorElement
    assert.equal(first.getAttribute('tabindex'), '0')
    assert.equal(second.getAttribute('tabindex'), '-1')
  })
})
```

- `render()` supplies a root frame, so entries that only *listen* for `handle.frame` events mount with no extra setup. Stub `frameInit.resolveFrame` only when the test triggers `handle.frame.reload()`.
- Module-scoped registration guards (`let listenersRegistered = false`) attach delegated listeners once per document; `cleanup()` does not remove them. Every test still needs its own fixture.
- Programmatic `.click()` on a tab anchor is safe (same-document hash change); never trigger `location.reload`/`assign` — see `test-harness-gotchas.md`.

### 3. Frame events: synthetic `Handle`

A `clientEntry` may key behavior on the enclosing frame's `reloadStart`/`reloadComplete` events (loading state, pre-swap flush, post-swap re-read). `render(<Entry ... />)` mounts the entry inside a root frame, so its listeners attach, but `RenderResult` exposes only `container`, `root`, `$`, `$$`, `act`, and `cleanup` — **not the entry's `frame`** — so there is no handle to dispatch on. A real frame navigation (form submit, `handle.frame.reload`) is e2e territory.

Call the `clientEntry` factory **directly** with a synthetic `Handle` whose `frame` is a plain `EventTarget`, and re-render into the test root on `update`. This is the pattern in `app/actions/lists/public/lists-loading.test.browser.tsx`; its `mountWithFrame` helper supplies `{ frame: new EventTarget(), props, signal, queueTask, update }` and returns `{ result, frame, dispose }`. `app/ui/pending-submit.test.browser.tsx` now follows §3b instead.

```tsx
let mounted = mountWithFrame(state())
mounted.frame.dispatchEvent(new Event('reloadStart'))
assert.ok(mounted.result.container.querySelector('[data-loading-list]'))

// reloadComplete reads the server marker the frame would have swapped in.
document.body.appendChild(markerWith(state()))
mounted.frame.dispatchEvent(new Event('reloadComplete'))
assert.ok(mounted.result.container.querySelector('#lists-title'))
```

### 3b. Navigation events: controllable `finished` promise

`PendingSubmitButton` no longer listens to frame `reloadStart`/`reloadComplete`. It uses `on('rmx:navigation', …)` and `event.finished` (#12306, renamed from `rmx:submission` at #12183), so no synthetic handle is needed: for a form submission the event is dispatched on the rendered submit button (the submitter) and bubbles through the owning form, and the test controls the completion promise directly.

```tsx
function pendingSubmission() {
  let resolve!: (signal: AbortSignal) => void
  let reject!: (error: unknown) => void
  let promise = new Promise<AbortSignal>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function submit(button: HTMLButtonElement, finished: Promise<AbortSignal>) {
  button.dispatchEvent(
    Object.assign(new Event('rmx:navigation', { bubbles: true }), { finished }),
  )
}
```

- Assert pending state immediately after dispatch, then resolve `finished` and flush a microtask to observe the resting state.
- Reject `finished` to prove a failed submission cannot leave the button stuck.
- Dispatch twice and resolve the first with an aborted signal to prove a superseded submission does not clear the newer one.
- Dispatch a frame `reloadStart`/`reloadComplete` and assert the button stays enabled: unrelated frame reloads must not drive submission-scoped pending UI.

### 4. Shared pitfalls

- **A stub that is never called makes an "assert zero calls" test pass vacuously.** Pair the not-called case with a positive case that proves the entry ran.
- **Module-scoped delegated listeners outlive a test.** Scope queries to `result.container` (self-contained entries) or the fixture (document-scoped entries), and remove fixtures in `afterEach` even when an assertion throws.
- **`matchMedia` must be stubbed per test and restored.** The Playwright project viewport decides the responsive branch, so `(max-width: 768px)` is not stable across projects.
- **Prefer `t.mock.getter(el, 'scrollHeight'|'clientHeight', () => …)` / `t.mock.method(el, 'scrollTo', …)`** over `Object.defineProperty`: these are inherited, some read-only, and `scrollTo` is overloaded, so a plain assignment needs an `as unknown as` cast. `t.mock` restores the original automatically at test end.
- **Don't scope document-scoped assertions to `result.container`.** The rendered marker is `display:none` and contains none of the UI; assert on the fixture host.
- **Reset the hash in `beforeEach`, not after.** Anchor clicks and `history.replaceState` mutate the iframe URL, and the next `init()` reads it.
- **Synthesise only what the frame-event factory touches at construction.** With `initialState` supplied the entry takes its initial branch and never reads `document.getElementById('lists-initial-state')` on mount; `reloadComplete` does, so add the marker to `document.body` (and remove it in `afterEach`) before firing that event.
- **The synthetic handle needs `frame`, `props`, `signal`, `update`.** `handle.update()` must re-render through `result.root.render(...)`; `handle.signal` must be a real `AbortSignal` because the factory passes it to native `addEventListener` (Bun rejects the SSR stub). Abort it in `afterEach`.
- **`rmx:navigation` tests dispatch on the button.** Keep the synthetic `Handle` for entries that genuinely consume frame events; do not route submission-scoped pending tests through `frame`. The event also fires for links, programmatic navigation, and Back/Forward, so a document-level listener must check `navigation.element` (the owning form) before treating it as a submission.
- **Stub `queueTask` when the exercised path opens a picker/dialog.** On the minimal synthetic handle it is `undefined`, so the click handler throws *after* setting dialog state: the dialog appears empty, and the search request that would fill it never runs. Add `queueTask: (task) => task()` or queue/drain it.
- **Hold the mutation response to test frame-navigation races.** Return a manually resolved promise from the `fetch` stub, dispatch `reloadStart`, swap in a different marker, dispatch `reloadComplete`, then resolve. Assert the new rows remain and the stale action is surfaced as cancelled.
- **This bypasses hydration.** Assert the entry's own render output, and keep one e2e for the real navigation wiring.
- **Both engines run.** Keep assertions engine-neutral (no `networkidle`, no native `<select>` change assumptions — see `test-harness-gotchas.md`).
- **Run the file explicitly:** `NODE_ENV=test npx remix test app/ui/<name>.test.browser.tsx` executes every configured project (this repo: `chromium` + `firefox`).

## Input-Modality CSS and Reorder Focus in Playwright

**Extracted:** 2026-10-26; revalidated 2026-11-23 for trigger-gated row menus.  
**Context:** `/lists` row action toolbar during ↑/↓ reorder, plus the shared admin/Verwaltung row-action grids. The duplicate-toolbar bug only appeared with a real pointer: a mouse click focused the arrow but did not match `:focus-visible`, while `:focus-within` kept the moved row's toolbar open next to the row that slid under the cursor. A later contract change gated every kebab-controlled overlay on the trigger instead of row hover, so tests must now hover the trigger.

### Problem

- **Component tests cannot fake pointer modality.** `.click()` does not set `:hover`, and `.focus()` keeps the last input modality. A control gated on `:focus-visible` behaves differently under a real mouse than under programmatic focus, and a `:focus-within`-based reveal can pass a component test while pinning two toolbars open in the browser.
- **Trigger-gated controls are not hittable at rest.** The cluster uses `opacity: 0; pointer-events: none`; Playwright's `action.hover()` fails until its explicit kebab trigger is hovered. A bare `click()` fails the same way **before Playwright moves the mouse**: the pre-click hit test resolves whatever sits under the target — typically the trailing data cell — and retries until timeout with `<td data-label="…"> … intercepts pointer events`. Hover the kebab first; hovering only the row must leave the cluster hidden. Raising the cluster's `z-index` does not help, because the hit test never reaches it.
- **The hydration gap swallows early clicks.** SSR CSS hover applies before hydration, but the click handler attaches with the deferred client entry. A click in that window is a silent no-op.
- **A reorder changes what is under a stationary pointer.** After the row moves, the cursor usually hovers a different row; focus may stay on the moved row's action. That combination is the bug, and it only exists in a real input session.
- **A transition hides the overlap.** A symmetric opacity crossfade leaves both clusters partially visible for ~120 ms, so a test that samples after a fixed timeout can miss it (or `isVisible()` can report both as visible because the cluster is laid out at opacity 0).

### Solution

#### 1. Drive the real pointer path in an e2e test

```ts
let row = page.locator('[data-item-id="item-b"]')
let kebab = row.locator('[data-item-menu-button]')
let down = row.locator('[data-item-actions] button[aria-label="Nach unten"]')

// Retry through hydration: hover CSS is already live, the handler is not.
let deadline = Date.now() + 15_000
while (Date.now() < deadline) {
  await kebab.hover() // reveal the cluster (pointer-events: none at rest)
  await down.hover() // now the action is hittable
  await down.click()
  try {
    await page.waitForFunction(
      () => [...document.querySelectorAll('[data-item-id]')][2]?.dataset.itemId === 'item-b',
      undefined,
      { timeout: 800 },
    )
    break
  } catch {
    // hydration gap — retry
  }
}
```

- A trigger-gated cluster cannot reveal itself for `.click()`: the pre-click hit test runs before the mouse move. Hover the kebab (or keyboard-focus an action) first; hovering only the row is intentionally a no-op. After the hover, `.click({ trial: true })` is a fast hit-test probe.
- **Case (2026-11-23):** after switching every admin/Verwaltung kebab to trigger-gated reveal, tests that still called `row.hover()` timed out with the row/trailing cell intercepting. Changing the helper to hover `[data-row-actions-trigger]` / `[data-item-menu-button]` fixed Chromium and Firefox. The row must be asserted passive separately.
- Seed equal-height rows (single-line labels) so assertions about which row is under the stationary pointer stay stable. Trigger-gated reveal must not open a row merely because it slid under the cursor, but future pointer actions may still use that geometry.
- For keyboard behavior, switch modality with a real key before focusing/activating:

```ts
await page.mouse.move(5, 5) // no hover in the picture
await page.keyboard.press('Tab') // keyboard modality
await up.focus()
await page.keyboard.press('Enter')
```

#### 2. Assert computed style + focus, and identify the row under the pointer

```ts
let state = await page.evaluate(() => {
  let rows = [...document.querySelectorAll('[data-item-id]')]
  return {
    visible: rows.flatMap((row) => {
      let cluster = row.querySelector('[data-item-actions]')
      if (!cluster) return []
      return Number(getComputedStyle(cluster).opacity) > 0.5 ? [row.dataset.itemId] : []
    }),
    active: document.activeElement?.closest('[data-item-id]')?.dataset.itemId ?? null,
    activeLabel: document.activeElement?.getAttribute('aria-label') ?? null,
    focusVisible: document.activeElement?.matches(':focus-visible') ?? null,
  }
})
assert.ok(state.visible.length <= 1)
assert.ok(state.visible.every((id) => id === state.active))
assert.equal(state.active, 'the-moved-row')
// Mouse-created focus is not focus-visible; trigger-gated reveal must stay shut.
assert.equal(state.focusVisible, false) // Chromium/Firefox
```

- Use `opacity > 0.5`, not `isVisible()`: the cluster is `display: inline-flex` at opacity 0.
- `document.elementFromPoint(x, y)?.closest('[data-item-id]')` tells you which row the stationary cursor actually hovers after the move. With trigger-gated reveal, hovering that row is not sufficient to open its cluster; assert the cluster stays at `opacity: 0` unless the pointer is over the kebab or overlay.
- For a transient crossfade, install a `requestAnimationFrame` sampler before the click and collect `{ t, opacity, top }` for ~500 ms; if the desired behavior is "never two visible", remove the transition and assert the settled state rather than tolerating the fade.

#### 3. Prove the test catches the old behavior

Temporarily restore the old CSS/handler, run the single e2e file, and confirm the specific assertion fails. Restore the fix and run both configured browsers:

```sh
NODE_ENV=test npx remix test --type e2e <file> --concurrency 1 --project chromium
```

A regression test that only ever ran green is not evidence.

- When a suite arrives red, run the same file at the handoff/base commit before touching product code. A deterministic failure there means the test or product was already broken — classify it before fixing it.

#### 4. Don't infer focus from DOM identity after a keyed reorder

Keyed reconciliation may `insertBefore` the clicked row's node (the focused button is detached → `document.activeElement` falls to `<body>`) or move a sibling and leave the clicked row in place (focus survives). "Keyed by id" does not mean "focus survives". Assert `document.activeElement.closest('[data-item-id]')` and the action label; if focus must continue on the same control, restore it by id in a `handle.queueTask` after the update, with a row fallback when the control is disabled at the visible boundary.

### Related

- `remix3 § UI > CSS & Layout`→ `references/remix3-css-and-layout/responsive-layout.md` — the reveal CSS and `:focus-visible` gating this test protects.
- `remix3 § UI > Client Entries`→ `references/remix3-client-entries/keyboard-navigation.md` — focus-by-id after a reorder.
- `references/remix3-testing/test-harness-gotchas.md`, `testing-methodology.md` — hydration-gap retries and baseline attribution for a flaky e2e.
- `references/remix3-testing/test-suite-isolation.md` — `t.serve` + seeded DB fixtures.
- `app/actions/lists/lists-row-toolbar.test.e2e.ts` — working exemplar.

## Portaled Overlay and Icon Affordance Verification

**Extracted:** 2026-12-08  
**Context:** Adopting `@remix-run/ui/tooltip` for the header and chatlog pane. Asserting `data-open` alone passed while the body-portaled popup could still paint behind the sticky header; the tooltip is visual-only, so the trigger needs an accessible name; and an icon-only audit is the cheapest guard against future unlabeled controls.

### Problem

- A portaled popup is `position: fixed` in `<body>` with `z-index: calc(var(--rmx-layer-base, 0) + var(--rmx-layer-order, 0))`. A browser test that only checks `data-open` cannot tell whether it paints above the sticky header, is clipped by an ancestor, or falls outside the viewport.
- Tooltip popups are deliberately visual-only: no `role`, no `aria-describedby` link. `title` is not a substitute for an accessible name, and a `title`-only trigger gives keyboard/touch users nothing.
- A responsive wrapper can be `display: none` at the browser-test viewport, so `element.focus()` silently fails and the tooltip never opens. Programmatic focus also does not always match `:focus-visible`, especially on anchors.

### Solution

#### 1. Open through focus, then assert paint order and viewport bounds

```ts
await page.locator('#theme-toggle[data-theme-toggle-ready]').waitFor({ timeout: 15_000 })
await page.locator('#theme-toggle').focus()
await page
  .locator('[data-app-tooltip]', { hasText: 'Design umschalten' })
  .first()
  .waitFor({ state: 'visible', timeout: 5_000 })

let geometry = await page.evaluate(() => {
  let popup = document.querySelector('[data-app-tooltip][data-open]') as HTMLElement
  let rect = popup.getBoundingClientRect()
  let hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
  let header = document.querySelector('header')
  return {
    rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
    viewport: { width: innerWidth, height: innerHeight },
    topmost: hit instanceof Node && (hit === popup || popup.contains(hit)),
    popupZ: getComputedStyle(popup).zIndex,
    headerZ: header ? getComputedStyle(header).zIndex : 'none',
  }
})

assert.ok(geometry.rect.left >= 0 && geometry.rect.top >= 0)
assert.ok(
  geometry.rect.right <= geometry.viewport.width &&
    geometry.rect.bottom <= geometry.viewport.height,
)
assert.equal(
  geometry.topmost,
  true,
  `popup center must be topmost (popup z=${geometry.popupZ}, header z=${geometry.headerZ})`,
)
```

- Focus only after the client entry hydrates (see the readiness-marker trap below). The popup mounts
  lazily on first open, so waiting for `[data-app-tooltip]` before the first focus/hover hangs.
- The center may hit a child; accept `hit === popup || popup.contains(hit)`.
- `elementFromPoint()` is the paint-order assertion. The computed z-index values make the failure actionable.

#### 2. Assert theme tokens, not a fixed palette

```ts
let colors = await page.evaluate(() => {
  let popup = document.querySelector('[data-app-tooltip][data-open]') as HTMLElement
  let read = () => {
    let style = getComputedStyle(popup)
    return `${style.backgroundColor}|${style.color}|${style.borderColor}`
  }
  document.documentElement.setAttribute('data-theme', 'light')
  let light = read()
  document.documentElement.setAttribute('data-theme', 'dark')
  return { light, dark: read() }
})
assert.notEqual(colors.light, colors.dark, 'surface must follow theme tokens')
```

This catches a fixed light-only surface that looks fine in the default theme.

#### 3. Audit icon-only controls for accessible names

```ts
let unnamed = await page.evaluate(() => {
  let selector = 'a[href], button, [role="button"], [role="menuitem"]'
  return [...document.querySelectorAll(selector)]
    .filter((element): element is HTMLElement => element instanceof HTMLElement)
    .filter((element) => {
      if (element.closest('[hidden], [inert], [aria-hidden="true"]')) return false
      if (element.getClientRects().length === 0) return false
      if (element.getAttribute('aria-label')?.trim()) return false
      if (element.getAttribute('aria-labelledby')?.trim()) return false
      return !element.textContent?.replace(/\s+/g, ' ').trim()
    })
    .map((element) => ({ tag: element.tagName.toLowerCase(), html: element.outerHTML.slice(0, 220) }))
})
assert.deepEqual(unnamed, [])
```

- Run it on representative pages (home, admin chatlog, settings) after a real navigation; SSR markup is enough.
- The audit intentionally ignores `title`: it is a hover fallback, not an accessible name.
- Skip hidden/inert/zero-layout controls, or the closed mobile drawer produces false positives.

#### 4. Adoption contract that makes the tests meaningful

- `tooltip.trigger()` hydrates only inside a `clientEntry`; server-rendered page markup gets `data-state` but no behavior. Wrap the control in a client entry (or add one) before expecting hover/focus.
- Keep `aria-label` on the trigger matching the tooltip text, and remove `title` to avoid a double tooltip.
- A shared wrapper (`app/ui/theme/tooltip.tsx`) owns `Portal`, surface/arrow tokens, and placement; `tooltip.trigger()` stays at the call site.
- `tooltip.GroupContext` makes adjacent triggers (settings/logout) open immediately once warm.
- Per-row server icons (chatlog list actions, appointment row actions) keep native `title`; one client entry per row is not worth the hydration cost. Record the exception.

#### Hidden-wrapper and focus-visible traps

- If a responsive wrapper is `display: none` at the test viewport, `focus()` targets a non-rendered element; check `getClientRects().length`. Run the e2e at a viewport where it is visible, or set the wrapper’s inline `display` only in a browser test.
- In browser tests, `focus({ focusVisible: true })` works for anchors in Chromium/Firefox; in e2e prefer real keyboard modality. A plain `anchor.focus()` may not match `:focus-visible` and will not open the tooltip.
- The shared wrapper mounts its popup lazily on first open. In browser tests, focus/hover first, then
  wait for `[data-app-tooltip]`; in e2e, wait for the client entry’s hydration marker
  (e.g. `[data-theme-toggle-ready]`) before focusing.
- The popup keeps `data-open` until its finite exit transition finishes. After Escape, wait for the
  attribute to disappear (`t.waitFor(() => !popup.hasAttribute('data-open'))`); a zero-delay timer
  assertion fails once the surface animates.
- Warm group swaps set `[data-instant]` on the next popup. Open one trigger by focus, then dispatch
  `pointerenter` on a sibling and assert the newly open popup’s text plus `data-instant`.
  Focus-to-focus is not instant: `focusStart` bypasses the group’s warm check, while hover uses it.

### Related

- `references/remix3-rendering-ui/first-party-ui-blocks.md` — tooltip primitive, visual-only contract, and app adoption.
- `references/remix3-client-entries/shell-overlay-portal.md` — shell stacking contract and portal destinations.
- `references/remix3-testing/browser-test-authoring.md` — real pointer vs `:focus-visible`, and `elementFromPoint()` for hover geometry.
- `references/remix3-testing/browser-test-authoring.md` — rendering client entries in browser tests.
- `references/remix3-testing/testing-methodology.md` — deciding browser vs e2e.

## When to Use

- A `*.test.browser.tsx` must assert a `clientEntry` side effect driven by `getBoundingClientRect`, `scrollHeight`/`clientHeight`, `matchMedia`, or `scrollTo`/`scrollIntoView`.
- A `*.test.browser.tsx` targets a full-page `clientEntry` that queries `document`/`window`; browser tests pass alone but fail together, or a test sees an unexpected active tab/panel.
- A `*.test.browser.tsx` must drive `reloadStart`/`reloadComplete` (loading/pending state, pre-swap flush, post-swap re-read), and `render(<Entry/>)` gives no frame handle.
- A `*.test.browser.tsx` must assert pending/optimistic UI driven by `rmx:navigation`, and the test needs to control success, failure, or supersession via `event.finished`.
- You are adding regression coverage for a geometry-driven or responsive branch and need a matching positive case.
- A hover/focus-revealed control (row toolbar, menu, tooltip) passes a component test but misbehaves with a real mouse.
- The bug or fix depends on `:hover`, `:focus-visible`, `:focus-within`, or pointer-vs-keyboard modality.
- A reorder/filter slides a row out from under a stationary pointer, or changes which row is hovered.
- A transition/crossfade makes an element look duplicated or flicker; you must assert exactly one visible instance.
- You add an e2e regression test and need proof that it fails on the pre-fix code.
- Adding or reviewing a portaled tooltip, popover, menu, or dialog; `data-open` is green but the surface is behind chrome or clipped.
- A browser/e2e test asserts state but not geometry, paint order, or theme.
- Auditing icon-only buttons/links, especially after removing `title`.
- Adopting a new `@remix-run/ui` overlay primitive.
