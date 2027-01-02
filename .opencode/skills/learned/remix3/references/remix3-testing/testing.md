# Testing: Browser Test Authoring, Harness Gotchas, Methodology, and Isolation

**Consolidated:** 2027-01-02 namespace digest from `browser-test-authoring.md`, `testing-methodology.md`. Each former file is preserved as an H2 section below; its own provenance lines stay at the top of that section.

**Sections:** Browser Test Authoring and Test Harness Gotchas · Testing Methodology, Hygiene, and Isolation.

---
## Browser Test Authoring and Test Harness Gotchas

**Consolidated:** 2026-12-17 from `browser-test-authoring.md`, `test-harness-gotchas.md`.

Consolidated from: `cliententry-browser-tests.md`, `input-modality-and-hover-testing.md`, `portaled-overlay-and-icon-affordance-verification.md`. Each section keeps the original app seams and traps; vendor API detail stays in the installed guides and package READMEs.

### Browser-Testing clientEntry Enhancements

**Source:** consolidated from `remix3-cliententry-browser-test-stubs`, the document-scoped full-page pattern (session 2026-10-04), and the frame-event synthetic-handle pattern.  
**Extracted:** 2026-09-13 … 2026-10-04  
**Revalidated:** 2026-12-29 against preview release `v0.0.20261221-main-9ab112e2` / source `9ab112e2` (guide chapter 15 md5 `f6da726ccd671f57d8b50d60d59f17e8`, renumbered from `13-testing.md` at #12585 with the introduction tightened at #12597; app seams and `render`/`act`/`cleanup`/`t.mock` anchors re-checked; previous 2026-12-15 at `8c0f8106` chapter 13 md5 `8af36435…`; earlier 2026-11-17 at `a5cc1ea2` with `@remix-run/test` 1.1.0 property/accessor mocks and #12306 navigation events).  
**Context:** Four shapes of `*.test.browser.tsx` coverage for a `clientEntry`: geometry/media-driven side effects, full-page document-scoped enhancers, frame-event state machines (`reloadStart`/`reloadComplete`), and navigation-event state machines (`rmx:navigation` + `event.finished`). The vendor guide `node_modules/remix/guides/15-testing.md` owns the generic `render`/`act`/`cleanup` API; this reference is the app delta.

#### 1. Geometry and media stubs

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
- `matchMedia` stubbed per test (`t.mock.method` in newer tests; the appointment fixture restores its helper in `afterEach`).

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

#### 2. Full-page, document-scoped entries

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
- Programmatic `.click()` on a tab anchor is safe (same-document hash change); never trigger `location.reload`/`assign` — see the Browser Test Authoring section above.

#### 3. Frame events: synthetic `Handle`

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

#### 3b. Navigation events: controllable `finished` promise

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

#### 4. Shared pitfalls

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
- **Both engines run.** Keep assertions engine-neutral (no `networkidle`, no native `<select>` change assumptions — see the Browser Test Authoring section above).
- **Run the file explicitly:** `NODE_ENV=test npx remix test app/ui/<name>.test.browser.tsx` executes every configured project (this repo: `chromium` + `firefox`).

### Input-Modality CSS and Reorder Focus in Playwright

**Extracted:** 2026-10-26; revalidated 2026-11-23 for trigger-gated row menus.  
**Context:** `/lists` row action toolbar during ↑/↓ reorder, plus the shared admin/Verwaltung row-action grids. The duplicate-toolbar bug only appeared with a real pointer: a mouse click focused the arrow but did not match `:focus-visible`, while `:focus-within` kept the moved row's toolbar open next to the row that slid under the cursor. A later contract change gated every kebab-controlled overlay on the trigger instead of row hover, so tests must now hover the trigger.

#### Problem

- **Component tests cannot fake pointer modality.** `.click()` does not set `:hover`, and `.focus()` keeps the last input modality. A control gated on `:focus-visible` behaves differently under a real mouse than under programmatic focus, and a `:focus-within`-based reveal can pass a component test while pinning two toolbars open in the browser.
- **Trigger-gated controls are not hittable at rest.** The cluster uses `opacity: 0; pointer-events: none`; Playwright's `action.hover()` fails until its explicit kebab trigger is hovered. A bare `click()` fails the same way **before Playwright moves the mouse**: the pre-click hit test resolves whatever sits under the target — typically the trailing data cell — and retries until timeout with `<td data-label="…"> … intercepts pointer events`. Hover the kebab first; hovering only the row must leave the cluster hidden. Raising the cluster's `z-index` does not help, because the hit test never reaches it.
- **The hydration gap swallows early clicks.** SSR CSS hover applies before hydration, but the click handler attaches with the deferred client entry. A click in that window is a silent no-op.
- **A reorder changes what is under a stationary pointer.** After the row moves, the cursor usually hovers a different row; focus may stay on the moved row's action. That combination is the bug, and it only exists in a real input session.
- **A transition hides the overlap.** A symmetric opacity crossfade leaves both clusters partially visible for ~120 ms, so a test that samples after a fixed timeout can miss it (or `isVisible()` can report both as visible because the cluster is laid out at opacity 0).

#### Solution

##### 1. Drive the real pointer path in an e2e test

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

##### 2. Assert computed style + focus, and identify the row under the pointer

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

##### 3. Prove the test catches the old behavior

Temporarily restore the old CSS/handler, run the single e2e file, and confirm the specific assertion fails. Restore the fix and run both configured browsers:

```sh
NODE_ENV=test npx remix test --type e2e <file> --concurrency 1 --project chromium
```

A regression test that only ever ran green is not evidence.

- When a suite arrives red, run the same file at the handoff/base commit before touching product code. A deterministic failure there means the test or product was already broken — classify it before fixing it.

##### 4. Don't infer focus from DOM identity after a keyed reorder

Keyed reconciliation may `insertBefore` the clicked row's node (the focused button is detached → `document.activeElement` falls to `<body>`) or move a sibling and leave the clicked row in place (focus survives). "Keyed by id" does not mean "focus survives". Assert `document.activeElement.closest('[data-item-id]')` and the action label; if focus must continue on the same control, restore it by id in a `handle.queueTask` after the update, with a row fallback when the control is disabled at the visible boundary.

#### Related

- `remix3 § UI > CSS & Layout`→ `references/remix3-css-and-layout/css-and-layout.md` — the reveal CSS and `:focus-visible` gating this test protects.
- `remix3 § UI > Client Entries`→ `references/remix3-client-entries/client-entries.md` — focus-by-id after a reorder.
- `references/remix3-testing/testing.md` — hydration-gap retries and baseline attribution for a flaky e2e.
- `references/remix3-testing/testing.md` — `t.serve` + seeded DB fixtures.
- `app/actions/lists/lists-row-toolbar.test.e2e.ts` — working exemplar.

### Portaled Overlay and Icon Affordance Verification

**Extracted:** 2026-12-08  
**Context:** Adopting `@remix-run/ui/tooltip` for the header and chatlog pane. Asserting `data-open` alone passed while the body-portaled popup could still paint behind the sticky header; the tooltip is visual-only, so the trigger needs an accessible name; and an icon-only audit is the cheapest guard against future unlabeled controls.

#### Problem

- A portaled popup is `position: fixed` in `<body>` with `z-index: calc(var(--rmx-layer-base, 0) + var(--rmx-layer-order, 0))`. A browser test that only checks `data-open` cannot tell whether it paints above the sticky header, is clipped by an ancestor, or falls outside the viewport.
- Tooltip popups are deliberately visual-only: no `role`, no `aria-describedby` link. `title` is not a substitute for an accessible name, and a `title`-only trigger gives keyboard/touch users nothing.
- A responsive wrapper can be `display: none` at the browser-test viewport, so `element.focus()` silently fails and the tooltip never opens. Programmatic focus also does not always match `:focus-visible`, especially on anchors.

#### Solution

##### 1. Open through focus, then assert paint order and viewport bounds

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

##### 2. Assert theme tokens, not a fixed palette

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

##### 3. Audit icon-only controls for accessible names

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

##### 4. Adoption contract that makes the tests meaningful

- `tooltip.trigger()` hydrates only inside a `clientEntry`; server-rendered page markup gets `data-state` but no behavior. Wrap the control in a client entry (or add one) before expecting hover/focus.
- Keep `aria-label` on the trigger matching the tooltip text, and remove `title` to avoid a double tooltip.
- A shared wrapper (`app/ui/theme/tooltip.tsx`) owns `Portal`, surface/arrow tokens, and placement; `tooltip.trigger()` stays at the call site.
- `tooltip.GroupContext` makes adjacent triggers (settings/logout) open immediately once warm.
- Per-row server icons (chatlog list actions, appointment row actions) keep native `title`; one client entry per row is not worth the hydration cost. Record the exception.

##### Hidden-wrapper and focus-visible traps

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

#### Related

- `references/remix3-rendering-ui/rendering-ui.md` — tooltip primitive, visual-only contract, and app adoption.
- `references/remix3-client-entries/client-entries.md` — shell stacking contract and portal destinations.
- `references/remix3-testing/testing.md` — real pointer vs `:focus-visible`, and `elementFromPoint()` for hover geometry.
- `references/remix3-testing/testing.md` — rendering client entries in browser tests.
- `references/remix3-testing/testing.md` — deciding browser vs e2e.

### When to Use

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

---

### Test Harness Gotchas (Playwright, browser tests, HTTP mocks)

**Source:** consolidated from `remix3-playwright-sse-networkidle-hang`, `chromium-window-location-reload-unforgeable`, `select-change-events`, `static-element-waitfor-content-not-existence`, `mock-http-external-service-dynamic-port`, `playwright-capture-swallowed-exception-stack`, `remix-test-coverage-flag-forwarding`, `home-nav-hydration-e2e-flake`

**Extracted:** 2026-06-23 … 2026-12-12
**Revalidated:** 2026-12-29 against preview release `v0.0.20261221-main-9ab112e2` / source `9ab112e2` (guide chapter 15 md5 `f6da726ccd671f57d8b50d60d59f17e8`, renumbered from `13-testing.md` at #12585 with the introduction tightened at #12597; `t.mock`/`t.waitFor` API re-checked against `node_modules/remix/src/test/README.md`; WebKit workflow is manual-only after the nightly was disabled); previously 2026-12-15 at `8c0f8106` chapter 13 md5 `8af36435…`, 2026-11-25 at `24311e52` (unref'd `AbortSignal.timeout()` worker-exit gotcha) and 2026-11-13 at `5af14d52` (`@remix-run/test` 1.1.0 adds `t.waitFor()` and property/accessor mocking; `mockImplementationOnce(impl, onCall?)` still indexes by absolute call number).
**Context:** Cross-cutting failures in this app's `remix test` browser/e2e suites. For Remix-specific wiring see the Testing Methodology section below and the Browser Test Authoring section above.

#### `networkidle` never settles on SSE pages

Remix 3 pages mount live `text/event-stream` channels (`/appointments/new/events` plus chat, agent-events, and webhook-requests routes). The browser keeps the `EventSource` open, so `page.waitForLoadState('networkidle')` waits forever for zero in-flight requests. The same trap hits `Promise.all([waitForLoadState('networkidle'), click(...)])`.

Never use `networkidle` on a page (or after an action) that mounts an SSE/streaming connection. Wait on state that completes:

```js
// navigation — stable DOM anchor
await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15000 })
await page.waitForSelector('[data-appointments-table]', { timeout: 8000 })

// signed-in submit → redirect: wait for the URL
await page.click('button[type="submit"]')
await page.waitForURL((u) => u.pathname === '/' && !u.pathname.startsWith('/auth'), { timeout: 8000 })

// click that swaps the wizard panel
await page.waitForSelector('[data-wizard-form]', { timeout: 8000 })
```

Pick a real state-specific anchor (`[data-appointments-table]`, `[data-wizard-form]`, `[data-create-panel]`). Add a short `waitForTimeout` only if a `clientEntry` effect (scroll, toggle) must settle before the assertion.

#### `window.location` navigation is unforgeable

`window.location.reload` (and `window.location` itself) cannot be stubbed in real Chromium:

```js
window.location.reload = () => {}                         // TypeError: read only
Object.defineProperty(window.location, 'reload', {...})   // same
Object.defineProperty(window, 'location', {...})          // same
```

A test that renders a component calling `window.location.reload()` (e.g. on an SSE `invalidate`) **actually reloads the page**; the pending `await` never resolves and the runner hangs with `Timed out waiting 90000ms for browser test progress`. The same applies to `location.assign`, `location.replace`, and `location.href = ...`, including helpers that navigate on the caller's behalf. Even jsdom-like harnesses where other `window` props are assignable cannot replace `Location` — only that object is hardened.

Treat window-mode navigation as **not assertable in a real browser** and choose one of:

1. **Skip it** — no production change; document why.
2. **Add an injectable reload seam** (`reload?.() ?? window.location.reload()`) and assert the spy.
3. **Assert a pre-reload side-effect** (status flag, skip-params early return).
4. **Extract a pure predicate** — e.g. `isSameOriginFrameSource(url)` for a resolver guard that would otherwise call `location.assign`; assert the predicate and that `fetch` was not called.

**Frame reload** (`frame.reload()`) is not a problem — only window-mode navigation leaves the test page.

If a dormant `.tsx` browser test starts hanging after the glob widens, run that file alone under an OS-level `timeout` to isolate it.

#### Native `<select>` change events

- `page.selectOption()` fires the remix `on('change')` handler in **Chromium and Firefox** once the client entry has attached its listener.
- A synthetic `sel.dispatchEvent(new Event('change', { bubbles: true }))` after `sel.value = 'az'` reaches a raw `addEventListener('change')` but **not** the remix mixin handler in Chromium. The mixin attaches via `addEventListener` with no `isTrusted` gate, so do not assume equivalence on selects.
- The identical synthetic dispatch **does** reach handlers on `<input type="checkbox">`; host element type matters.
- Keyboard ArrowDown/typeahead on a closed dropdown works in Chromium only.

Drive native selects with `page.selectOption` on both engines. **Wait for the client entry's readiness marker first** (the listener is attached during hydration, so a selection in the gap is a silent no-op), then assert that the DOM reflects the change. Same pattern as `selectItems` in the lists e2e files. This is the same hydration-gap family as the hover-reveal pointer-event issue.

#### Wait for content, not existence

Existence-check waits (`!!getElementById(x)`) break when an element changes from dynamically created to statically present in the fixture: the wait passes instantly on the empty shell, and the next `textContent` assertion fails.

Make the wait predicate overlap the assertion:

```ts
await waitFor(() => {
  let gate = document.getElementById('ae-confirm-gate')
  return !!gate && gate.textContent?.includes('Cancel Jane Doe?')
})
```

If you assert on `textContent`, wait on `textContent`.

#### `t.waitFor()` polling assertions (#12224)

`t.waitFor(condition, { interval, timeout })` retries an assertion until it stops throwing or rejecting. Defaults are 50 ms between attempts and a 1 s overall deadline; the timeout error keeps the last failure as `cause`. It uses **real timers even when `t.useFakeTimers()` is active**, and it cancels when the test aborts or finishes.

```ts
await t.waitFor(() => {
  let status = container.querySelector('[data-save-status]')
  assert.equal(status?.textContent, 'Gespeichert')
})
```

The first successful return value wins — even `false` or `undefined` — so the callback must assert, not return a boolean. Do not pass an existing `waitFor(predicate)` helper's boolean predicate directly; it stops on the first `false`. Use `t.waitFor` for polling DOM assertions (`waitForDom` is retired); `nextDomMutation()` remains in `test/dom.ts` only for order-sensitive waits. E2E tests still use Playwright's `page.waitFor*`.

#### Wait for the destination, not any matching element

After a navigation click, `page.locator('main h1').first().waitFor()` can resolve on the **source**
page — the login page has an `h1` too — so the test starts interacting while the destination
document is still replacing the source. This made `home-nav-responsive.test.e2e.ts` flake (2/10
runs) under load: the drawer opened on the outgoing page, then the home document replaced it, or
the click landed before `NavToggle` had hydrated.

Wait for the destination URL instead, then for the client entry's hydration marker:

```ts
await page.waitForURL((url) => url.pathname === routes.home.href(), { timeout: 15_000 })
await page.locator('main h1').filter({ hasText: 'Verwaltung' }).first().waitFor({ timeout: 15_000 })
await page.locator('#nav-toggle[data-nav-toggle-ready]').waitFor({ timeout: 15_000 })
await page.locator('#nav-toggle').click()
```

The home-specific content wait matters: the URL can change while the outgoing header (and its stale readiness marker) is still mounted, so URL + marker alone still flaked. After waiting for the home hero plus hydration the test passed 10/10 Firefox runs.

`NavToggle` sets `data-nav-toggle-ready` when its delegated document listeners attach. It resolves
`#nav-toggle`/`#nav-drawer` by id on every event instead of capturing nodes, so a layout re-render
can replace either element without rebinding; the drawer's open state lives on the native
`<dialog>`, not in a mirrored class.

#### Mock an external HTTP service on port 0

Two problems: the real service may already own the port (`EADDRINUSE`), and a module-level `const URL = process.env.X ?? 'default'` is evaluated at import time — too early for `before()` to override it, so the test silently skips the forwarding path.

Use a function-wrapped env read plus an OS-assigned port:

```ts
// controller: read at request time
function externalUrl(): string {
  return process.env.EXTERNAL_URL ?? 'http://127.0.0.1:8644/endpoint'
}
```

```ts
import { createServer } from 'node:http'

let mockServer: ReturnType<typeof createServer>

before(async () => {
  await new Promise<void>((resolve) => {
    mockServer = createServer((req, res) => {
      res.writeHead(202, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ status: 'accepted', delivery_id: 'test-123' }))
    })
    mockServer.listen(0, '127.0.0.1', () => {
      let addr = mockServer.address()
      if (addr && typeof addr === 'object') {
        process.env.EXTERNAL_URL = `http://127.0.0.1:${addr.port}/endpoint`
      }
      resolve()
    })
  })
})

after(async () => {
  mockServer?.close()
  delete process.env.EXTERNAL_URL
})
```

Verify the forward by its side effect (query the DB for the stored response status), not by a mock-side assertion alone.

#### Deterministic waits: markers, MutationObserver, fake timers

The #12198 pattern is: synchronize on the event that means the work finished, not on an
elapsed duration. This repo's app-side surfaces:

- **Browser tests:** prefer `t.waitFor(() => assert…)` (real timers, cancels with the test).
  `test/dom.ts` keeps `nextDomMutation()` for order-sensitive waits; it has no polling
  equivalent. Do not reintroduce a `setTimeout(resolve, 25)` polling helper when the
  predicate reads DOM state; keep a timeout only as the failure bound.
- **E2E hydration markers:** client entries stamp a client-only `data-*-ready` attribute
  after they install listeners (`ref()` is browser-only, so the marker never appears in
  server HTML). Current markers: `data-lists-ready` (`lists-view.tsx`),
  `data-lists-search-ready` (`lists-search.tsx`), `data-sidebar-toggle-ready`
  (`sidebar-toggle.browser.tsx`), `data-page-scroll-reset-ready`
  (`page-scroll-reset.browser.tsx`), and `data-page-size-sync-ready` /
  `data-page-size-keys-ready` (`page-size-*.browser.tsx`). Wait for the marker, then
  interact once; do not retry a click on a fixed interval. After a frame reload that
  replaces the marker's element, wait for it again.
  - **Reuse the existing marker, and place it on an element that exists in every state.**
    Before adding a `data-*-ready`, grep the app surface for one that already fires there
    (`data-lists-ready` is on the lists card root, so it is present for empty and new
    lists too). A marker on a conditional container — the item list only renders once
    `items.length > 0` — never appears for the empty state and hangs the wait. In a
    typing helper, wait for the marker with `state: 'attached'`, then type, then assert
    the settled value with a 5 s bound; a value that still fails to settle is a real
    regression, not a hydration flake (`typeInto` in `lists-client-edit` /
    `lists-client-nav` e2e).
- **Server writes:** wait for the mutation response (`page.waitForResponse` matching the
  method/path, or `postData().includes(marker)`) and then read the database once. Polling
  a DB row with `waitForTimeout` hides which request actually committed it.
- **Debounce assertions:** use `t.useFakeTimers()` and advance past the window instead of
  sleeping. Fetch continuations that read `Response.json()` still need real macrotask
  turns; the lists autosave suite captures `realSetTimeout` before installing fake timers
  and flushes with `act(() => realSetTimeout(resolve, 0))`.

Retained time-based waits are negative observations with no completion event: a CSP
violation window, a view-only sort proving no PATCH after the debounce, a promise contract
that must never settle, and animation/WAAPI settling loops. Give each one a comment
saying why no observable signal exists.

#### Pick the reproduction browser from the error message

`DOMException` messages are engine-specific. A report without a browser name still tells you where to reproduce:

- Firefox: `Node.insertBefore: Cannot insert a Text as a child of a Document`
- Chromium: `Failed to execute 'insertBefore' on 'Node': ...`

In the source case Chromium silently tolerated the malformed diff (only a 404 console warning) while Firefox threw — reproducing in the wrong engine chases a crash that does not happen there.

#### `mockImplementationOnce` indexes are absolute, not "next pending"

The #12097 `.mock` controls on `t.mock.fn`/`t.mock.method` (preview release
`v0.0.20261221-main-9ab112e2`) number one-shot overrides by absolute call index. Consecutive
`mockImplementationOnce(impl)` calls made before any invocation both register at
the current call index (`calls.length`, still `0`), so the second silently
replaces the first and the next call falls through to the default. Pass the
zero-based index explicitly when queuing responses:

Observed symptom: the first call consumes the last-queued response, the first
response is never used, and a later call reaches the real/default implementation
(for example, a forecast payload parsed as a geocode result, surfacing as
`Location "…" not found`).

```ts
let fetchMock = t.mock.method(globalThis, 'fetch')
fetchMock.mock.mockImplementation(() => Promise.reject(new Error('unexpected')))
fetchMock.mock.mockImplementationOnce(geocode, 0)
fetchMock.mock.mockImplementationOnce(forecast, 1)
```

`t.mock.method(globalThis, 'fetch')` also restores the original method when the
test ends, so the manual `globalThis.fetch = original` try/finally is
unnecessary.

Vendor reference: `node_modules/remix/src/test/README.md` § "Mocks and Spies"
(the "defaults to the next call" wording means the current call index). Pair it
with `callCount()` to prove every queued request ran.

#### `t.mock.property()` and accessor spies (#12225)

`@remix-run/test` 1.1.0 adds Node-shaped property/accessor mocking:

- `t.mock.property(object, key, value?)` proxies a **configurable own data property** on a non-array object and tracks reads/writes (`accesses`, `accessCount()`, `mockImplementation(value)`, `mockImplementationOnce(value, onAccess?)`, `resetAccesses()`, `restore()`). Omitting `value` keeps the original; explicitly passing `undefined` replaces it with `undefined`. Functions are not supported.
- `t.mock.getter(object, key, getter?)` / `t.mock.setter(object, key, setter?)` replace one half of an accessor and preserve the paired half. The method forms are `t.mock.method(object, key, impl, { getter: true })` / `{ setter: true }`; the two flags cannot be combined.
- Target the prototype that owns a browser property's descriptor (e.g. `Navigator.prototype.onLine`), not the instance.
- `process.env` is not a `property()` target — Node rejects the accessor descriptor. Assign `process.env` directly and register restoration (e.g. `t.after`).
- Reading `.mock` on the returned proxy always returns the context, even if the target has a field with that name; read the original field from the original object.

App call sites: `app/ui/viewport-bootstrap.test.browser.tsx` (cookie getter/setter), `app/ui/appointments-new.test.browser.tsx` (scrollHeight/clientHeight getters + scrollTo method), and `app/ui/row-context-menu.test.ts` (fake `location.href` data property). Prefer them over manual descriptor save/restore when a test must flip a feature flag or spy on a getter.

#### `t.useFakeTimers()` fakes `Date`, not just timers

Since preview release `0cab1903` (remix #12203) `t.useFakeTimers()` also fakes `Date`, `performance.now()`, `setImmediate()`/`clearImmediate()` and `AbortSignal.timeout()`, and it clears real timers on restore. Fake time starts at the Unix epoch (`0`), so a test that reads `Date.now()`/`new Date()` while the clock is active sees 1970 rather than the wall clock. Pass a start time when the code under test stamps or compares dates:

```ts
let timers = t.useFakeTimers({ now: new Date('2026-11-11T12:00:00Z') })
```

App call sites: `app/actions/lists/public/lists-autosave.test.browser.tsx` (item stamps) and `app/ui/toast.test.browser.tsx` both pass that `now`; the toast host's display/exit phases are plain `setTimeout` calls, and its entrance flip uses `requestAnimationFrame`.

#### `AbortSignal.timeout()` can never fire in a test worker

`AbortSignal.timeout(ms)` uses an **unref'd** timer: it does not keep the Node event loop alive. When a
server test's only pending work is that signal — a middleware/handler awaiting it, or a test awaiting
`signal.addEventListener('abort', …)` — the worker has nothing referenced left, exits before the
deadline, and `remix test` reports the file as failed with no tests:

```
Warning: Detected unsettled top-level await at .../worker-process.js:4
Error running app/.../x.test.ts: Worker process exited with code 13
ℹ files 0
ℹ fail 1
```

This is not an assertion failure or a normal hang. Observed 2026-11-25 while unit-testing
`app/middleware/request-timeout.ts`: a probe passed `setTimeout(20)` after 21 ms, then never fired the
`AbortSignal.timeout(20)` that followed.

- Production code that must be testable: use a referenced timer and clear it —
  `let controller = new AbortController(); let timer = setTimeout(() => controller.abort(reason), ms);
  try { … } finally { clearTimeout(timer) }`. `app/middleware/request-timeout.ts` uses this, and its
  test observes the 504 at ~20 ms.
- A test that deliberately exercises production `AbortSignal.timeout()` should call
  `t.useFakeTimers()` (the harness replaces `AbortSignal.timeout` too, see above) and
  `timers.advance(ms)`, or keep a referenced timer pending alongside it.
- Isolate a suspect file with
  `NODE_ENV=test npx remix test <file> --type server --concurrency 1 --only "<test name>"`. The
  exit-13 / `files 0` signature points at an unsettled promise, not a failing assertion.

#### Run coverage in one `remix test` invocation

`npm test -- --coverage` is broken twice over. npm appends script arguments to the end of the whole
`&&` chain, so the flag lands on the last command (`npm run test:e2e --coverage`) and npm 12
rejects it as an unknown CLI flag (`EUNKNOWNCONFIG: Unknown cli flag: --coverage`). Even after
forwarding, three separate `remix test` runs each write their own report: the CLI only combines
server, browser, and e2e maps inside one invocation (`allCoverageMaps` →
`generateCombinedCoverageReport`), so `.coverage` would end up containing just the last type.

Use the dedicated script, which runs all three types together:

```sh
npm run test:coverage
# rm -rf .coverage && NODE_ENV=test remix test \
#   --type server --type browser --type e2e --coverage --concurrency 2
```

The `rm -rf .coverage` is not cosmetic: `collectServerCoverageMap` reads every `coverage-*.json`
in the directory, and the vendor's cleanup is commented out, so raw V8 data from earlier runs
accumulates into the merged report.

One invocation also runs `test/setup.ts` once, so server, browser, and e2e share a single test
database (the separate `npm test` phases each get a fresh one). Tests that assume an empty DB fail
only in the combined run. Two real cases surfaced this: `lists copy`/`duplicate` e2e tests asserted
the sidebar row count grows, but the sidebar caps at 15 rows, so a new row replaces the last one —
match the copied row by title instead; and the target picker's search input shrank below its 44px
touch target once the unpaginated candidate list filled the dialog — `flexShrink: 0` +
`minHeight: 44px` on `targetPickerSearchStyle` fixed the layout.

The same npm argument placement explains why `npm test -- <glob>` only filters the e2e phase; use
`npm run test:server -- <glob>` (or `test:browser` / `test:e2e`) to target one type.

`test:coverage` is also the heaviest run in the repo (~23 min at `--concurrency 2`). On a loaded dev
machine the vendor's hardcoded 90s browser-progress timeout can fire during the Firefox browser
phase with `(0/N files completed)`; that is a harness timeout, not a test failure (run
`npm run test:browser` standalone to confirm). Rerun on a quiet machine/CI. Browser-test coverage is
collected only for Chromium (`coverageEnabled = e2e.coverage && browserType() === 'chromium'`), so a
Firefox browser-phase timeout does not skew the report, but it still makes the command exit 1.

#### WebKit is opt-in and skips `rel=prefetch` hints

Safari-engine coverage is opt-in: `PLAYWRIGHT_WEBKIT=1` defines the `webkit` project in
`playwright.config.ts`, and `npm run test:webkit` runs the browser and e2e suites with
`--project webkit`; `.github/workflows/webkit.yml` runs the same on manual dispatch only (the
nightly schedule was disabled after its runner never started a test file). The
`--project` flag overrides the `remix.json` project allowlist, so an opt-in run does not
require changing the default project list.

- Playwright WebKit 27.2 returns `false` from
  `document.createElement('link').relList.supports('prefetch')`; Chromium and Firefox
  return `true`. `app/assets/frame-asset-prefetch.browser.ts` must keep the
  `relList.supports('prefetch')` guard: a WebKit warm still serves the frame HTML, but
  destination assets start cold. The browser tests assert that no-op path instead of
  hint markup.
- `prefetchFrameAssets()` returns its discovery promise so tests can await the HTML
  parse before asserting the no-op; navigation callers may ignore it.
- On Fedora the Playwright Ubuntu fallback build downloads but does not launch:
  `libicudata.so.74` (then `libicui18n.so.74`, `libicuuc.so.74`, `libjpeg.so.8`) is
  missing. Ubuntu 24.04 CI gets them from `pnpm exec playwright install --with-deps
  webkit`. Do not install host packages just for a local spike.
- Playwright WebKit is engine coverage, not the Safari app. A green run does not prove
  iOS Safari scroll restoration or platform integration; the support floor stays
  Safari/iOS 18.2+.

#### When to Use

- You need to run the opt-in WebKit project or diagnose a WebKit-only failure.
- A Playwright navigation/submit hangs on a page with an SSE/EventSource channel.
- A browser test hangs after code calls `window.location.reload()`/`assign`/`replace`/`href`.
- A remix `on('change')` handler on a native `<select>` does not fire under Playwright.
- A `waitFor` existence check passes instantly but the next content assertion fails.
- A handler calls an external HTTP service that may already be running locally.
- You need to choose Chromium vs Firefox from a DOMException report.
- You queue several `t.mock` one-shot implementations and only the last one runs.
- `npm test -- --coverage` exits with `EUNKNOWNCONFIG`, or a coverage report only reflects one type.
- A navigation e2e test flaps because a generic wait (`main h1`) resolves on the source page, or a client-entry click is a no-op before hydration.

---

## Testing Methodology, Hygiene, and Isolation

**Consolidated:** 2026-12-17 from `testing-methodology.md`, `test-suite-isolation.md`.

Consolidated from: `testing-hygiene.md`, `e2e-boundary-audit.md`, `architecture-fitness-tests.md`, `rendered-html-conformance-html-validate.md`. Each section keeps the original app seams and traps; vendor API detail stays in the installed guides and package READMEs.

### Testing Hygiene (ad-hoc verification, crash stacks, HTML escaping)

**Source:** consolidated from `ad-hoc-verification-safety`, `playwright-capture-swallowed-exception-stack`, `remix3-html-amp-escaped-assertions`  
**Extracted:** 2026-08-30 … 2026-09-30  
**Context:** Test-writing and verification practices that prevent false positives, live-data damage, and blind debugging. For harness failures see the Browser Test Authoring section above; for state isolation see the Test Suite Isolation section below.

**Extended:** 2026-11-10 by the `/admin/uploads` PDF-export visual check

#### Ad-hoc browser checks must not mutate the persistent database

Clicking through the running dev server is fine for read-only checks, but it shares the persistent `DATABASE_URL`. Exercising a destructive control to prove a behavior executes a real write.

The trap is the app's destructive controls (`clearAll` in `app/actions/lists/public/lists-client.tsx` and the sidebar delete forms): `✕ Alle löschen` opens the shared confirmation dialog, and accepting deletes every item and autosaves. A script that "reopens the menu and clicks confirm to test dismissal" performs a live delete.

Live destructive controls to avoid in ad-hoc checks:

- `/lists` overflow menu → `✕ Alle löschen`, `✕ Auswahl löschen`, `✔ Nur Erledigte löschen`
- row/sidebar delete forms (`data-confirm` → `ConfirmDelete`)

Instead:

1. **Prove the behavior non-destructively** — open the menu and dismiss via an outside click or `Escape`, or assert `details[open]`; never fire the action. See `lists-client-ops.test.e2e.ts` → "dismisses the overflow menu on outside click and Escape".
2. **Run destructive paths in the ephemeral test DB** — `t.serve(await createTestServer((request) => router.fetch(request)))` with self-seeded rows, deleted only in `finally` (`DELETE FROM lists WHERE id = $1`). See the Test Suite Isolation section below.
3. **Snapshot before touching a persistent DB** (row ids/counts), and avoid any click that can commit.
4. **Separate selection from mutation** — selection is often view-only and safe to automate.

#### Screenshot a UI change from an ephemeral e2e run

To verify *how* a change looks (control placement, responsive wrap, dark mode), render the page from
a throwaway `*.test.e2e.ts` against the ephemeral test DB instead of clicking through the dev server
(§ above). Seed what the page needs, add the session cookie, screenshot at desktop and phone widths.
(`t.serve(createTestServer(...))` + cookie wiring: see the Test Suite Isolation section below.)

```ts
// e.g. app/actions/admin/uploads/tmp-visual-check.test.e2e.ts — delete after the check
let server = await createTestServer((request) => router.fetch(request))
let page = await t.serve(server)
await page.context().addCookies([{ name: 'session', value: adminCookie.slice(8), url: server.baseUrl }])
await page.setViewportSize({ width: 1440, height: 900 })
await page.goto(routes.admin.uploads.index.href())
await page.locator('[data-uploads-pdf]').waitFor({ timeout: 15_000 })
await page.waitForTimeout(500)
await page.screenshot({ path: 'tmp/uploads-pdf-desktop.png' })
```

- **Write the image under the repo's gitignored `tmp/`.** In an agent shell `/tmp` is private to one
  command execution: `page.screenshot({ path: '/tmp/x.png' })` succeeds inside the test run, yet the
  next tool call sees no such file (checked 2026-11-10: bash `printf > /tmp/x`, then `ls /tmp/x` in a
  new execution → missing; the same file under `tmp/` persists). The e2e worker's cwd is the repo
  root, so the relative `tmp/<name>.png` path above lands in the workspace.
- Repeat at a phone viewport (`{ width: 390, height: 844 }`, `fullPage: true`) and assert the page
  does not scroll sideways:
  `page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)`
  ≤ 1.
- Delete the seeded rows in the test (`DELETE … WHERE filename LIKE '<prefix>-%'`) and then delete the
  throwaway `*.test.e2e.ts` — it is a verification artifact, not a test to ship.

#### Capture a stack swallowed by a crash card

When the client runtime catches a render/DOM error and renders its own error card, Playwright's `pageerror` and console listeners only see the message, never the stack — the app's `try/catch` consumes the exception.

Wrap the throwing DOM API in `page.addInitScript` (runs before app code, re-arms per document) and stash the stack on `window`:

```ts
await page.addInitScript(() => {
  const orig = (Node.prototype as any).insertBefore
  ;(Node.prototype as any).insertBefore = function (node: Node, child: Node | null) {
    try {
      return orig.call(this, node, child)
    } catch (e: any) {
      ;(window as any).__ibStack = e.stack
      ;(window as any).__ibParent = this.nodeName
      ;(window as any).__ibNode = node.nodeName
      throw e
    }
  }
})
```

Drive until the card shows, then read `window.__ibStack`.

- Wrapping **one method** is enough when the message names it (`Node.insertBefore`); otherwise wrap `insertBefore`/`appendChild`/`removeChild` together.
- Capture `this.nodeName`/`node.nodeName` to answer "inserted what into where" (`#text` into `#document`).
- This works because the card replaces content client-side without navigation; if the failure navigates, write to `sessionStorage` instead (it survives same-origin navigation) — `addInitScript` re-arms each document.
- The stack shows the full async chain; in the real case it revealed SSE `invalidate` → `window.location.reload()` → Navigation-API interception → frame reload → stream diff.

#### Rendered HTML escapes `&` in test assertions

`assert.ok(text.includes('?filter=enabled&sort=name&order=asc'))` fails even though the component renders that URL. `response.text()` returns serialized HTML, and `&` in attribute values becomes `&amp;`:

```html
<a href="/admin/users?filter=enabled&amp;sort=name&amp;order=asc">Aktiv</a>
```

Match the escaped form:

```ts
let text = await response.text()
assert.ok(
  text.includes('?filter=enabled&amp;sort=name&amp;order=asc'),
  'Aktiv tab should reset the offset',
)
```

- `&` → `&amp;` (and `"` → `&quot;`) in rendered attribute values; absence assertions need the escaped form too.
- Prefer asserting a redirect `Location` header when possible — headers keep the raw `&` and are not HTML-escaped.

#### Probe upload endpoints with raw multipart and non-POST methods

**Extended:** 2026-12-15 by the §11 files-and-assets re-audit; 2026-12-27 by the §13 re-audit; 2026-12-29 by the §15 testing re-audit

The built-in `FormData`/`File` helpers hide two browser behaviors that upload handlers must handle:

- `new FormData().append('file', new File([], ''))` serializes without a `filename` parameter, while a browser sends an untouched `<input type="file">` as a file part with `filename=""`. A handler that rejects an empty filename as an unknown extension passes the helper-based test and still fails real users. Build a raw multipart body with `filename=""` to reproduce it.
- Route/middleware tests that only use `POST` miss root middleware running before route dispatch. When `formData({ uploadHandler })` is selected by pathname, a `PUT`/`PATCH`/`DELETE` to that pathname can run the storage handler before CSRF or route matching responds. Loop the unsafe methods and assert no row/file was written.

Use the real router stack, not a unit call to the handler, so pre-parse auth/origin gates and middleware ordering are exercised too. Keep the probe as a permanent regression when the bug is security- or browser-shape-sensitive.

- A no-row/no-file assertion alone cannot distinguish a pre-parse rejection from a post-parse 403 that stored bytes and then cleaned them up. To prove the parser never ran, spy on the storage seam and assert zero calls: `t.mock.method(db, 'transaction')` for the bytea route (see the invalid-`Referer` case in `app/actions/admin/uploads/controller.test.ts`), or `uploadFiles.set` for the filesystem route. Conversely, for write-then-cleanup bugs, assert the cleanup result (no surviving row/file) after the 403/405 and verify the storage seam *was* reached when that ordering is expected.

App guards: `app/actions/admin/uploads/controller.test.ts` and `app/actions/admin/uploadnew/controller.test.ts` (non-POST method matrix + raw `filename=""` multipart).

#### Attribute a flaky e2e to the baseline before changing app code

Before spending a fix budget on a flaky e2e, reproduce it at the parent commit in a throwaway worktree: `git worktree add /tmp/opencode/bisect HEAD~2`, copy the project's `.env`, symlink `node_modules`, then run the single failing `*.test.e2e.ts` there 3×. Same failures at the baseline prove the flake predates the session's changes. Measure honestly: 5 repeat runs single-file, plus one batch at the suite's `--concurrency`. One green run under noise is not a fix. Keep the `.env` copy local to the scratch worktree — never quote secrets into skill text, commits, or logs.

E2E typing is not a flake class anymore: since #12294 the runtime keeps text/checkbox/radio edits made before a control hydrates and replays them as synthetic `input`/`change` after handlers bind. Do not add type-settle/retype loops or avoid `fill()` for that reason; if a typed value still fails a DB/derived assertion, re-read the pre-hydration replay path and confirm the entry binds its handler before diagnosing hydration.

#### Audit a testing guide chapter against newly added tests

**Extended:** 2026-12-29 by the §15 testing re-audit

A green suite does not prove newly added tests still follow the framework's
test APIs. When re-auditing chapter 15 after a batch of commits:

- Diff the test files added or changed since the previous audit and grep them
  for hand-restored global overrides (`window.fetch =`, `globalThis.fetch =`,
  `window.matchMedia =`, manual `Object.defineProperty` stubs). Prefer
  `t.mock.method`/`t.mock.getter`/`t.mock.setter`; when a stub is needed in
  `beforeEach` (hooks receive no test context), use standalone `mock.method(...)`
  and restore in `afterEach`, or move the stub into the test helper that receives `t`.
- Replace local `setTimeout` polling helpers with `t.waitFor(() => assert...)`.
- Verify every new `*.test.e2e.ts` has a row in `docs/e2e-boundary-inventory.md`
  classifying its real integration boundary.
- Re-check owner-reference pin/md5/version/count claims (e.g. html-validate
  version, chapter md5) and update `docs/guide-skill-coverage.md`.

### E2E boundary audit: keep one e2e per real integration path

**Extracted:** 2026-11-12  
**Context:** A project has both browser tests (`*.test.browser.tsx`) and e2e tests

(`*.test.e2e.ts`). E2E is slower and flakier because it re-tests client behavior
through the full server/router/browser stack.

#### Problem

An e2e suite grows by default: every new UI behavior gets an e2e case because the
existing e2e file already has setup. The suite then pays browser startup, SSR,
DB round-trips, and frame navigation for assertions that only need a DOM node,
a stubbed fetch, or a keyboard event. Flakes increase because each e2e case adds
more parallel server/DB/SSE load.

Browser tests are not automatically better. They are cheaper and more direct,
but they bypass real hydration, real frame navigation, and the real server. The
goal is not "move everything"; it is to place each failure mode at the cheapest
layer that can still catch it.

#### Boundary inventory

Classify every e2e test before changing it:

| The test needs... | Keep it in e2e? |
| --- | --- |
| a real HTTP/router/SSR response | yes |
| a real frame swap, named-frame registration, or history/navigation behavior | yes |
| a real DB row, `If-Match`, merge/copy/move persistence | yes |
| a real upload/download/zip/pdf response | yes |
| CSP enforcement or report delivery | yes |
| a live SSE/streaming connection | yes |
| only client state, rendering, keyboard/focus, stubbed fetch | no — browser test |
| only CSS geometry/layout that a real browser can measure | browser test, unless the geometry depends on the real frame/shell |
| hover/pointer modality that `.click()`/`.focus()` cannot reproduce | e2e or a real-pointer browser test; see the Browser Test Authoring section above |

#### Migration procedure

1. **Baseline first.** Record full browser and e2e counts/runtime before changing
   anything. Do not compare a targeted run to a full run.
2. **Write the browser test first.** Render the client entry directly (or use
   `createRoot`/`run()` with a stubbed `resolveFrame`), stub `fetch`, and assert
   the same failure mode the e2e test protects.
3. **Prove it catches the regression.** If the browser test would pass with the
   production bug reintroduced, it is not equivalent; keep the e2e assertion.
4. **Slim or remove the e2e case.** Keep one small integration smoke per real
   endpoint/path (for example one autosave round trip, one merge, one download).
   Delete duplicated client assertions rather than adding another e2e variant.
5. **Measure again.** Report browser/e2e counts and runtime before → after, and
   list which case each retained e2e still protects.
6. **Repeat one file/describe block at a time.** Small commits are easier to
   review and revert than a suite-wide move.

#### Rules

- **Never weaken coverage to reduce a count.** The browser test must fail for
  the same regression, not merely assert a similar-looking DOM state.
- **One e2e per integration path.** Real server writes, frame navigation, file
  transfer, CSP, and SSE deserve an e2e; combinations of client states do not.
- **Use signals, not sleeps.** Wait for hydration markers, mutation responses,
  URL/content changes, or event promises. The deterministic-wait patterns are in
  the Browser Test Authoring section above.
- **Keep pointer-modality cases honest.** `.click()` never sets `:hover`; a
  browser test can pass where a real mouse fails. Keep the real pointer path in
  e2e when hover/focus reveal is the behavior under test.
- **Hydrate before native selections.** `page.selectOption()` reaches the remix
  change handler in both Chromium and Firefox once the client entry has attached
  it; a synthetic `change` dispatch does not. Wait for the readiness marker
  instead of retrying in the hydration gap.
- **WebKit is opt-in engine coverage.** In this app, `npm run test:webkit`
  (`PLAYWRIGHT_WEBKIT=1`) runs browser + e2e under Playwright WebKit. It is
  engine coverage, not the Safari app; the support floor stays Safari/iOS 18.2+.
  Do not fake Safari coverage with a Chromium "safari-sized" viewport.

#### App evidence (2026-11-12)

- Current shape after the wait cleanup: ~1,030 browser tests vs 224 e2e tests.
- Retained e2e examples: lists autosave round trip, copy/merge/move persistence,
  PDF/zip downloads, CSP route matrix + report delivery, frame history
  replacement, real view-transition/scroll restoration.
- Browser-test candidates: sidebar menu dismissal/focus, page-size keyboard
  stepping/sync, list row menu actions, client-only autosave payloads, lazy-frame
  deferral, frame fallback/retry, error-card animation.
- The new coverage added during that cleanup was browser/unit only; no new e2e
  tests were added.

#### App evidence (2026-12-29)

`docs/e2e-boundary-inventory.md` records 82 e2e files / 87 suites / 216 tests
(216 per Playwright project, 432 across Chromium + Firefox), 99 browser files /
158 suites / 1,546 tests, and 254 server files / 434 suites / 2,820 tests
(2,818 pass, 1 skipped, 1 todo). The 2026-12-29 §15 audit inventoried the 14
e2e files added since 2026-12-15; every one keeps a real integration boundary:
real frame PRG/hydration and reused-control sync (`admin-page-size-sync`,
`admin-users-form`, `report1-filter-sync`), real server-confirmed undo rows
(`admin/lists`, `admin/messages`, `client`, `lists`, and `verwaltung`
`*-delete-undo`), real DB persistence (`lists-clear-all`, `lists-nested`), a
real frame 5xx recovery path (`service-unavailable`), and real shell/viewport
geometry (`appointments-new-table-fit`, `home-layout`, `app-footer`). Earlier
retained e2e files cover prefetch/claim HTTP, post-hydration frame GETs, SSE
refreshes, SSR/pointer/viewport contracts, and document-shell structure.
Client-state cases stay in `*.test.browser.tsx`; `test/utils.test.ts` §"test
discovery hygiene" still fails the server suite when a leftover
`*.test*.{ts,tsx}` probe remains under `tmp/`.

### Architecture fitness tests (invariants the type system can't enforce)

**Extracted:** 2026-11-29  
**Context:** Several app conventions are enforced by prose only — the route

contract's mutation→GET twin rule, the `app/data` leaf direction, and the
single-source navigation labels. Each now has a server-side test under `app/`,
run by the `test:server` leg, that derives its universe from source instead of a
hand-maintained list.

#### Problem

An invariant stated only in a comment or in `AGENTS.md` compiles, passes
`remix doctor`, and fails silently the first time someone adds the next route,
import, or nav entry. The route contract is the concrete case: a frame-targeted
form commits its action path as the frame `src` (see
`remix3-frame-cliententry/frame-cliententry.md`), so every mutation
route needs a same-path GET twin. The app had 13 `*Resolve` routes added
one-by-one with a prose comment per site, and four `verwaltung.offerings` paths
(`PUT`/`DELETE /:id`, `POST /config`, `POST /week`) were still missing theirs — a
reload of a saved offering 404'd.

#### The tests and what each owns

| Test | Invariant | Failure it prevents |
| --- | --- | --- |
| `app/route-contract.test.ts` | Every unsafe leaf (POST/PUT/PATCH/DELETE) has a same-path GET/ANY leaf or a self-cleaning exemption; each method+path pair is registered once; nav entries point at registered GET routes; breadcrumb labels key real paths | A mutation path that 404s on a frame reload; a shadowed duplicate route; a sidebar link that 404s |
| `app/layering.test.ts` | `app/data` never imports `ui`/`actions`/`middleware`/`router`; `ui` and `assets` reach action code only through `public/`; `utils` ↛ `ui`; middleware ↛ `actions`/`router` | An inverted dependency that only fails at asset-build time (or creates the `AppContext` cycle) |
| navigation registry (in `route-contract.test.ts`) | Sidebar label == breadcrumb label for the same href; unique nav ids; label keys are real routes or parent paths | A renamed page whose breadcrumb silently keeps the old wording |

The layering scan covers 540 production modules / 2,252 relative imports in ~30 ms; none of
the three needs a database, though the global test setup still runs.

#### The shape that works here

1. **Derive the universe, never list it.** `collectLeaves({ ...routes, legal, system })`
   walks the runtime route tree (duck-typed on `.method` + `.pattern.source`); the
   layering test walks `app/` and resolves every relative specifier; the nav test
   reads `ADMIN_NAV_GROUPS`/`ROUTE_LABELS`. A hand list rots the same way the
   comments did.
2. **Self-cleaning exemptions.** An exemption may survive only while it is still
   true: the test fails if the key no longer exists, is no longer a mutation, or
   has gained a GET twin. That makes the table living documentation instead of a
   suppression list.
3. **Classify exemptions by transport, not convenience.** The only honest reason a
   mutation path needs no renderable twin is that the frame never commits it — see
   the taxonomy below. A reason must be re-checkable (name the file or mechanism).
4. **Guard the scan against silent no-ops.** The layering test asserts
   `files >= 400` / `edges >= 1500`, so a broken walker or regex cannot pass every
   rule vacuously.
5. **Make the message name the offender.** `assert.deepEqual(violations, [], msg)`
   replaces the diff with `msg`, so embed the list (`POST /x (key)`,
   `app/data/a.ts -> app/ui/b.tsx`).
6. **Prove the test bites** before declaring it done: inject the violation,
   confirm the named failure, revert. Do this for every new fitness test.

#### Transport taxonomy for route-contract exemptions

| Kind | Evidence at the call site | Why no GET twin |
| --- | --- | --- |
| `native-form` | plain `<form method="POST">`, `data-rmx-document`, or JS `form.submit()` — **no `data-rmx-target`** | the browser performs a document POST; the PRG redirect sets the next address |
| `client-fetch` | `fetch`/`sendBeacon`/`EventSource` in a clientEntry | the action path is never an address |
| `machine-endpoint` | JSON/token/webhook/CSP-report response | never rendered as a page |
| `no-submit-site` | no reference in `app/ui`/`app/assets` | nothing can commit the path; flag it for deletion |

The reliable signal is the form's **`data-rmx-target`**: only an intercepted form
commit sets `topFrame.src` to the action path (`component/src/runtime/frame.ts`,
`getSourceElementNavigation`).

#### Resolver drift guard (SSR equivalence)

A resolver that re-implements `index`'s query parsing drifts silently. Two habits:

- **One renderer per grid.** Extract the index body into `render<X>Index(context)`
  and have `index` plus every `*Resolve` call it; the three `show` twins share
  `editPanelRedirect(indexHref, rawId)` (`app/utils/grid-state.ts`).
- **Assert the pages are identical.** `normalizeGridHtml()` (`test/utils.ts`)
  strips per-render noise, then the test compares the bodies byte for byte:
  `<script>` blocks (import map, entry, `rmx-data` client-entry ids),
  `<!-- rmx:h:… -->` hydration markers, `nonce="…"`, the CSRF token in
  `<meta name="csrf-token">` and `_csrf` inputs, and `name="returnTo"` (derived
  from the request URL, so it legitimately differs). Used by
  `admin-chatlog.test.ts` / `admin-messages.test.ts`.

#### When not to use

- Style/preference rules — encode those as lint rules instead.
- Rules already enforced by the type system, `router.map()` startup throws, or
  asset `allowFiles` (a test would duplicate the failure, not surface it).
- A one-off migration check — a script is enough.

### Rendered-HTML Content-Model Conformance (html-validate)

**Applies to:** html-validate 11.30.0 (devDependency), Remix 3 server tests.
See `.htmlvalidate.json`, `app/html-conformance.test.ts`.

#### Why

`remix-a11y/no-nested-interactive` (`scripts/oxlint-plugins/no-nested-interactive-plugin.ts`)
only walks literal JSX in app source. A component prop (`<a>{children}</a>`) or a raw
`remix/html-template` string bypasses it. Validating the actual `router.fetch(...)`
response with `element-permitted-content` closes the gap (bug class 553bbc4, 0bd7076).

#### Config and API (verified against the installed types)

- `.htmlvalidate.json` MUST set `"extends": []`. Without it the loader default is
  `Config.defaultConfig()` = `{ extends: ["html-validate:recommended"] }`, so every
  recommended rule fires and buries `element-permitted-content`.
- `new HtmlValidate()` uses that built-in preset and **never reads `.htmlvalidate.json`**.
  Read the file with `new HtmlValidate(new FileSystemConfigLoader())`; the CLI
  (`node node_modules/html-validate/bin/html-validate.mjs file.html`) does read it.
- `FileSystemConfigLoader` is **asynchronous**: `validateStringSync` throws
  `Cannot use asynchronous config loader with synchronous api`. Use
  `await hv.validateString(html, absoluteFilename)` with a path under the repo root so
  discovery does not depend on the runner cwd.
- `MIN(uuid)` does not exist in Postgres; resolve `?editing=<id>` with
  ``SELECT id FROM ${table} ORDER BY id LIMIT 1`` (`webhook_requests.id` is UUID).

#### Frame `<head>` artifacts

The render runtime streams scoped styles as an inline `<head>` block right after the
`<!-- rmx:f:HASH -->` frame marker, so html-validate reports `<head>` under a body
element. Strip every head block — only body content models are in scope:

```ts
let documentHtml = html.replace(/<head>[\s\S]*?<\/head>/g, '')
```

#### Shape of the test

- `before()`: `initializeAppDatabase()`, admin/user cookies via
  `createAuthCookieWithCsrfForUser(email)`.
- Fetch each curated route; assert `response.status === 200` and
  `html.includes('<html')` (frame fragments are not documents).
- Collect every `report.results[].messages` entry (ruleId, message, line, column) and
  assert zero at the end so the failing element is visible in one run.
- Pair it with a negative case: `<a href="#"><button>x</button></a>` must be invalid and
  include `element-permitted-content` — a checker that cannot fail is worthless.
- Dev-only: no runtime import; `remix.json` `denyFiles: ["app/**/*.test.*"]` keeps the
  test and the devDependency out of the asset graph.

#### What it caught

- `<h2>` inside the admin `NavCard` `<span>` (fixed: `<div>`).
- `ConnectionIndicator`'s inline `<style>` inside its `<div>` (fixed: `sse-pulse`
  keyframes moved to the document shell in `app/ui/document.tsx`).

#### Cross-reference

`remix3-rendering-ui/rendering-ui.md` owns the `<a><button>` bug
class and the `buttonLink()` fix; this check is additive to the AST rule.

### When to Use

- You are about to verify a UI change against the running dev server and the path includes a delete/reset/confirm control.
- A control arms on the first click and confirms on the second; a scripted double-click is a live delete.
- A crash card hides the real exception stack from `pageerror`/console.
- An assertion on an `href`/`action`/query string in rendered HTML fails unexpectedly.
- You need a screenshot to check a UI change's placement or responsive layout without touching a persistent DB.
- The e2e suite is slow or flaky and many cases only assert client behavior.
- A new UI behavior is about to be added as another e2e case by default.
- You need to decide whether a failing test belongs in browser or e2e before writing it.
- You are auditing an existing suite for duplicated coverage.
- An invariant is enforced only by comments, `AGENTS.md`, or reviewer memory; a new architecture fitness test is needed.
- A workaround keeps being re-applied per site (`*Resolve`, `data-rmx-target`); derive the rule and remove the per-site workaround.
- A derived registry replaces parallel lists (labels, nav, frame targets).
- A rendered page needs content-model validation (`<a><button>`, `<h2>` in `<span>`, `<style>` in `<div>`).

---

### Test Suite Isolation

Consolidated from: `testing-methodology.md`, `state-isolation-and-e2e-serve.md`. Each section keeps the original app seams and traps; vendor API detail stays in the installed guides and package READMEs.

#### Parallel test interference via paginated views

**Source:** `remix-test-parallel-interference`  
**Extracted:** 2026-06-12  
**Context:** Removing dead test cleanup code after implementing ephemeral databases per test run. Some cleanup was still needed because parallel workers' data pushed assertions past a pagination page boundary.

**Updated:** 2026-09-27 — added the background-timer sweep failure mode; 2026-09-22 added the unscoped-`afterEach`-wipe failure mode; 2026-09-12 added the "fails in isolation too" fixture-determinism caveat.

##### Problem

After switching to ephemeral databases per test run, removing all `after()` cleanup hooks caused a test to fail intermittently in the full test suite (but always pass in isolation). The test created offerings and checked they appeared on a paginated page. With `OFFERINGS_PAGE_SIZE=12`, data from parallel test workers' setups pushed the test's own data past the page limit.

Root cause: data created by parallel workers' `setupTestEnvironment()` calls accumulates in the shared ephemeral DB. When the total exceeds the page size, the test's assertion fails because its data isn't displayed on the first page.

```
Seed offerings:      5
Test helper setups:  5 (one per parallel test file)
Test-specific data:  2
                    ───
Total:              12  ← exactly at OFFERINGS_PAGE_SIZE boundary
```

##### Solution

When removing test cleanup code after implementing ephemeral databases, verify each test file's assertions aren't sensitive to the total data volume on paginated pages:

1. **Diagnose by isolation:** Run the failing test file alone — if it passes, interference is the likely cause (but see the caveat below if it fails alone too)
2. **Count the data sources:** seed data + test helper data + test's own data + parallel workers' data ≤ page size?
3. **Fix options:**
   - **Keep cleanup for colliding data sources** — retain `after()` hooks only for tests that share paginated views
   - **Increase page size in test environment** — raise the limit so parallel data can't push past it
   - **Use unique filters** — scope assertions to specific identifiers instead of scanning the full page

###### Caveat: a shared-DB test can fail in isolation too

Passing in isolation is a strong interference signal, not the only cause of a shared-DB flake. If it fails alone, suspect a fixture that is not self-owned:

- **Unordered `LIMIT 1`** — `SELECT id FROM resources LIMIT 1` (no `ORDER BY`) picks an arbitrary row from a DB other suites have written to, so the picked row may not satisfy what the test asserts about it. Pick deterministically (`ORDER BY id`) and require the properties the test needs in the query (`JOIN … WHERE …`).
- **Seed rows are relative to today** — a filter test that relies on seeded weekday offerings (`Mon–Fri 8:00–18:00`) fails on weekends, once the default `day >= today` status window excludes every seeded row.

Fix by making the fixture self-owned: create the rows the assertion depends on and scope the assertion to identifiers the test owns (`rows.some(r => r.id === testId)`) instead of `rows.length >= 1` over a shared table. In the source case the pick became `JOIN offering_configs … ORDER BY r.id LIMIT 1` with an explicit throw when empty, and the filter test creates its own offering and filters by that resource's actual name.

###### An unscoped `afterEach` wipe deletes a parallel suite's live fixture

**Observed:** 2026-09-22 — `chat/gate-store.test.ts` "resolves a suspended question gate for a live run" failed once in a full run (`assert.ok(gate, 'suspended gate should resolve')`) and passed in isolation and in the next three full runs.

`chat/controller.test.ts`'s `afterEach` ran `DELETE FROM chat_runs` / `DELETE FROM chat_pending_gates` with no predicate. `gate-store.test.ts` and `run-store.test.ts` create their own fixture users and depend on their just-inserted `chat_runs` row surviving — `resolvePendingGate()` joins it (`JOIN chat_runs r ON r.run_id = g.run_id AND r.user_id = g.user_id`), so any overlap between the controller suite's teardown and their insert→assert window silently nulls the gate. `pool: 'forks'` isolates processes, not the shared database.

**Rule:** a test cleanup may only delete rows its own fixtures own. Resolve the ids the suite authenticates as once in `before()` and scope every delete to them:

```ts
suiteUserIds = (
  await Promise.all([getUserId('admin@newapp.com'), getUserId('user@newapp.com')])
).filter((id) => Number.isInteger(id))
// afterEach
await pool.query('DELETE FROM chat_runs WHERE user_id = ANY($1::int[])' , [suiteUserIds])
```

Keep the suite's own isolation (leftover rows still block the next test) without reaching into tables other suites own. Grep for the pattern when a shared-table test flakes: `grep -rn "DELETE FROM <table>'" app/` with no `WHERE` is the tell — unscoped deletes are the only cleanup that can cross suites.

###### A background timer started from shared init sweeps the old row your test just inserted

**Observed:** 2026-09-27 — `app/data/maintenance.test.ts` "deleteExpiredWebhookRequests deletes rows older than the retention window" failed once in a full run (`assert.ok(deleted >= 1)` → "Expected false to be truthy") and always passed in isolation.

`initializeAppDatabase()` started the retention timer unconditionally, and `startDatabaseMaintenance()` runs an **immediate** sweep before scheduling the interval. Every parallel worker calls `initializeAppDatabase()` in its suites' `before()` (and `test/setup.ts` calls it too), all against the same ephemeral DB. A sweep from another worker landing between the test's `INSERT` of a 31-day-old `webhook_requests` row and its own `deleteExpiredWebhookRequests(db, 30 days)` call deletes the row first, so the test's call returns `0`.

Root cause: this is a **production background job** (not test cleanup) that deletes by age, running in every test worker. It was the only age-based deleter in the suite; every other test delete is scoped by id / `source_ip` / filename prefix, which is why scoping cleanup (the previous section) could not fix it.

**Fix:** do not start background timers under test — guard the **start**, not the sweep function (which stays unit-testable against explicit windows):

```ts
export async function initializeAppDatabase(): Promise<void> {
  await applyAppSchema()
  await seed(db)
  if (process.env.NODE_ENV !== 'test') {
    startDatabaseMaintenance(db)
  }
}
```

**Detection:** when a shared-table test flakes on an age/retention assertion, check whether any code path deletes by timestamp (`created_at < $1`). Then look for a timer started from shared bootstrap rather than from the server entry:

```sh
grep -rn "startDatabaseMaintenance|setInterval" app/ | grep -v 'test'
```

The tell is a `setInterval`/`startXxx()` invoked from `initializeAppDatabase()` (or any shared bootstrap) instead of `server.ts`: it runs in every worker, not just the app process. This app already uses the same `NODE_ENV !== 'test'` guard for other background side effects (rate limiters, email, Mastra memory), so the guard is the established pattern rather than a new exception.

#### Remix 3 Test State Isolation and `t.serve` E2E Wiring

**Source:** App harness; primary API reference is the installed testing guide `node_modules/remix/guides/15-testing.md` — §"Isolate stateful app tests" and §"Test complete flows end to end".  
**Extracted:** 2026-09-26  
**Context:** Writing a `remix test` server/router test that shares session or database state, or an `*.test.e2e.ts` that drives the app through Playwright.

**Re-validated:** 2026-12-29 (guide chapter 15 re-audit at pin `v0.0.20261221-main-9ab112e2` / source `9ab112e2`; the chapter was renumbered from `13-testing.md` at #12585 and its introduction tightened at #12597, md5 `f6da726ccd671f57d8b50d60d59f17e8`; previous audit 2026-12-15 at `8c0f8106` md5 `8af36435…`). Node adapter boundary harness added 2026-11-28 (`app/utils/server-boundary.test.tsx`).

##### Problem

The guide describes the *shape* of the seams to use — a `createAppRouter(options)` factory, memory-backed session/DB/file storage, a `getResponseCookie` helper, and `createTestServer(router.fetch)` + `t.serve(...)`. This app already implements those seams under different names and on Postgres, so copying the guide's examples verbatim creates a second, divergent harness alongside the one every existing test uses.

##### Solution

Use the guide for the pattern; use these app-owned modules for the implementation.

**Runner configuration and scripts (the guide's `remix test` section)**

- `package.json` `test` is a three-leg chain (`test:server` → `test:browser` → `test:e2e`) with per-boundary concurrency 6/3/2, not a single `remix test` (commit `58ed1f1`: one `remix test` at concurrency 6 oversubscribes CPU while Chromium+Firefox run and flakes debounce/`waitForFunction`-budgeted browser/e2e tests). `npm test` still covers all three types, but `npm test -- --type …` (or `--watch`) appends the flag to the **last** chained command only (`test:e2e`). Use `npm run test:server`, `test:browser`, `test:e2e` while developing (append `--watch` to one of those, e.g. `npm run test:server -- --watch`); use `npm run test:coverage` when coverage matters (it is the single `remix test` invocation, because the CLI only combines server/browser/e2e coverage maps within one run).
- Fast local paths: `npm run test:quick` runs typecheck + server + browser and skips e2e; `npm run test:e2e:chromium`/`test:e2e:firefox` run one Playwright project; `npm run test:e2e:parallel` spawns both projects as separate `remix test` processes through `scripts/run-e2e-projects.ts`. Each process creates its own ephemeral Postgres database, so the two projects do not share test rows and their wall times overlap. Keep e2e concurrency at 2 inside each process: a 2026-11-24 probe of 11 `app/actions/lists` e2e files passed Chromium at concurrency 2 (~87 s) but one `lists-sidebar-menu` test timed out at concurrency 4 (~62 s), so the shared database, not CPU, is the limiting resource. The split-project lists run completed both suites in ~101 s; on that same measurement a full `npm run test:e2e:parallel` run passed 62 files / 161 tests per project in ~592 s wall time (Chromium ~490 s, Firefox ~590 s) versus ~1033 s for the serial two-project run (the suite has since grown to 82 e2e files / 87 suites / 216 tests per project, 432 across Chromium + Firefox). Use `npm run test:parallel` for the full suite, `test:quick` for typecheck+server+browser, and per-project scripts plus targeted file paths during iteration.
- `remix.json` `test.exclude` is `["node_modules/**"]` (since 2026-11-26, commit `5325227`): Bun's glob follows pnpm's package symlinks, so without it the runner collected dependency tests (`pg-protocol`, `pino`, the remix CLI template). Do **not** add `tmp/**`: the CLI applies `--glob.exclude` to positional globs too, which would break the chapter-audit probe workflow (`remix test tmp/<probe>.test.ts`). Probes are gitignored and must be deleted after use — since `tmp/**` stays discoverable, any leftover probe joins the full suite (`tmp/prefetch-*.test.e2e.ts` and `tmp/debug-lists.test.ts` from 2026-11-22…24 silently inflated the 2026-12-15 run to 236 server / 68 e2e files). `test/utils.test.ts` §"test discovery hygiene" now fails the server suite when a `*.test*.{ts,tsx}` file remains under `tmp/`.
- `remix.json` `playwright.projects` names `["chromium", "firefox", "webkit"]`; the CLI filters the projects defined by `playwright.config.ts` against that list, so the default run still resolves only Chromium + Firefox (WebKit is defined only under `PLAYWRIGHT_WEBKIT=1`), and `test:webkit` / `test:mobile` pass an explicit `--project` that replaces the config list. An unknown name in the config list is harmless while other projects match; an explicit `--project` with no match exits with “No playwright projects found”.
- Tests keep **literal request paths** to pin the public URL contract and use `routes.*.href()` for redirect-target assertions; this is the app policy recorded in `remix3 § Server` → `references/remix3-route-wiring/route-wiring.md`, not a guide-13 omission.
- CI runs `pnpm test` (the three legs) after `pnpm typecheck`/`lint`/`format` and installs Chromium+Firefox with `playwright install --with-deps`; it does not enable `--coverage`, so the 80/80/70/80 thresholds are an on-demand gate (`npm run test:coverage`), not a CI gate.

**Router factory (the guide's `createAppRouter`)**

- `app/router.ts` exports `createNewappRouter(options?: { sessionCookie?: Cookie; sessionStorage?: SessionStorage })` — the production composition root, deliberately factory-only.
- Router tests import the shared instance from `app/test-router.ts` (`export const router = createNewappRouter()`, built once at module-eval), not a singleton from `app/router.ts`. This is the module boundary the guide recommends, just app-named.
- For per-test session isolation (the guide's memory-session recipe), pass the seam into the factory — `createNewappRouter({ sessionStorage: createMemorySessionStorage() })` — rather than mutating module state. The shared `app/test-router.ts` instance is the default when a suite only reads session state.

**Database state (the guide's SQLite `:memory:` recipe does not apply here)**

- This app is Postgres. `remix.json` wires `test.setup` to `test/setup.ts`: `globalSetup` creates a fresh `newapp_test_<timestamp>_<pid>` database, rewrites `DATABASE_URL`, resets the schema, and runs `initializeAppDatabase()`; `globalTeardown` closes the pool and drops the database.
- Tests reach the DB through the pool in `test/pool.ts`; per-suite `setupTestEnvironment()` / `teardownTestEnvironment()` helpers live in `app/actions/verwaltung/controller.test-utils.ts`. Rows a test creates still need its own cleanup — the ephemeral DB only bounds it per run, not per test (see the Test Suite Isolation section below).

**Cookie round-trip (the guide's `getResponseCookie`)**

`test/utils.ts` already provides what the guide builds by hand:

- `extractCookie(response)` — parses `Set-Cookie` with `SetCookie.from` (`remix/headers`) and returns `name=value`; not hard-coded to the `session=` prefix the guide's helper searches for.
- `createCsrfSession(url)` — GET, then extract the session cookie and the `_csrf` token from the rendered form.
- `createAuthCookieWithCsrf()` / `createAuthCookieWithCsrfForUser(email)` — mint an authenticated session cookie directly, skipping the GET + token-extraction round-trip.

Send them the same way as the guide: `router.fetch(url, { headers: { Cookie: adminCookie } })`.

**Node adapter boundary (`createRequestListener` + `onError`) needs a real HTTP server**

`router.fetch()` stops at the router: it never exercises `createRequestListener`'s `onError`/abort policy, which owns the fallback generic 500 page (router-middleware throws, pre-shell render failures, and errors thrown by the router `errorHandler`) and client-disconnect handling. Routed action errors go through `app/ui/server-error-page.tsx`'s `errorHandler` and are exercised directly by `app/ui/server-error-page.test.tsx`; build a raw listener with the same wrapper as `server.ts` to cover the fallback boundary:

```ts
let handleRequest = createServerHandler(router)
let server = http.createServer(
  createRequestListener(
    (request, client: ClientAddress) => handleRequest(request, client.address),
    { onError: handleServerError },
  ),
)
```

Drive it with `http.request` rather than `fetch` (the abort case needs a socket you can destroy) and assert:

- a throwing action on a router without `errorHandler` → 500 HTML (`Serverfehler`), no exception detail in the body;
- a throwing root component → `router.fetch()` rejects and `render()`'s `onError` fires, and the adapter still answers 500;
- a client abort → the handler's `context.request.signal` aborts, cleanup settles, and `console.error`/`handleServerError` is not called.

`createServerHandler` expects a string client IP, not `createRequestListener`'s `ClientAddress` object: passing it directly stamps `X-Client-Ip` as `[object Object]` (typecheck rejects it). End each test by calling `server.closeAllConnections()` before `server.close(cb)` so a destroyed socket cannot hang teardown. Live guards: `app/utils/server-boundary.test.tsx` (2026-11-28) and `app/ui/server-error-page.test.tsx` (2026-12-22).

**End-to-end (`t.serve` + `createTestServer`)**

- The app form uses an arrow adapter, not the guide's direct reference: `let page = await t.serve(await createTestServer((request) => router.fetch(request)))`. Every existing `*.test.e2e.ts` (e.g. `app/actions/lists/lists-client-ops.test.e2e.ts`, `app/actions/agent-events/agent-events-frame-redirect.test.e2e.ts`) uses this shape.
- Create the server inside the test, not in a suite-level `before`: `t.serve(...)` closes the server and page when each test ends, so a shared server is dead for the second test.
- `t.serve(...)` closes the server and page after the test; database or file fixtures created outside it still need their own cleanup.
- Both configured projects (chromium + firefox) run every e2e file; WebKit is opt-in via `PLAYWRIGHT_WEBKIT=1` / `npm run test:webkit`. Only gate an assertion on a genuine engine capability difference that a configured engine actually lacks; do not add engine smoke branches for behavior all default engines support.

#### When to Use

- Removing test cleanup code after ephemeral database implementation
- Debugging a test that passes in isolation but fails in parallel suite
- Investigating whether pagination page sizes interact with parallel test data volume
- A shared-DB test that fails even in isolation — check for an unordered `LIMIT 1` pick or seed data whose relevance depends on today's date
- A shared-table test flakes on an age/retention assertion even though its cleanup is correctly scoped — suspect a background timer (retention/cleanup sweep) started from shared bootstrap and running in every worker
- A router test needs an authenticated request or a multi-request session flow, and you are about to hand-roll a `Set-Cookie` parser.
- A test mutates session or DB state and you need per-test isolation beyond the per-run ephemeral database.
- You are adding an `*.test.e2e.ts` and need this app's `t.serve` / `createTestServer` wiring.
- You need to test the app 500 page, render-failure rejection, or expected-abort suppression; `router.fetch()` alone never reaches the node adapter.
- The guide's `createAppRouter` / `getResponseCookie` / SQLite examples do not match this repo and you are tempted to add them alongside the real harness.
