# Test Harness Gotchas (Playwright, browser tests, HTTP mocks)

**Source:** consolidated from `remix3-playwright-sse-networkidle-hang`, `chromium-window-location-reload-unforgeable`, `select-change-events`, `static-element-waitfor-content-not-existence`, `mock-http-external-service-dynamic-port`, `playwright-capture-swallowed-exception-stack`, `remix-test-coverage-flag-forwarding`, `home-nav-hydration-e2e-flake`

**Extracted:** 2026-06-23 … 2026-12-12
**Revalidated:** 2026-12-15 against preview release `v0.0.20261215-main-8c0f8106` / source `8c0f8106` (guide chapter 13 md5 `8af36435…`; `t.mock`/`t.waitFor` API re-checked against `node_modules/remix/src/test/README.md`; WebKit workflow is manual-only after the nightly was disabled); previously 2026-11-25 at `24311e52` (unref'd `AbortSignal.timeout()` worker-exit gotcha) and 2026-11-13 at `5af14d52` (`@remix-run/test` 1.1.0 adds `t.waitFor()` and property/accessor mocking; `mockImplementationOnce(impl, onCall?)` still indexes by absolute call number).
**Context:** Cross-cutting failures in this app's `remix test` browser/e2e suites. For Remix-specific wiring see `test-suite-isolation.md` and `browser-test-authoring.md`.

## `networkidle` never settles on SSE pages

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

## `window.location` navigation is unforgeable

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

## Native `<select>` change events

- `page.selectOption()` fires the remix `on('change')` handler in **Chromium**, but **not Firefox**.
- A synthetic `sel.dispatchEvent(new Event('change', { bubbles: true }))` after `sel.value = 'az'` reaches a raw `addEventListener('change')` but **not** the remix mixin handler in Chromium. The mixin attaches via `addEventListener` with no `isTrusted` gate, so do not assume equivalence on selects.
- The identical synthetic dispatch **does** reach handlers on `<input type="checkbox">`; host element type matters.
- Keyboard ArrowDown/typeahead on a closed dropdown works in Chromium only.

Drive native selects with `page.selectOption` (Chromium), **retry until the DOM reflects the change** (the listener is attached by the client entry's render pass, so a click in the hydration gap is a silent no-op), and scope mutation assertions to Chromium with `isFirefox(page)` plus a render smoke check. Same pattern as `selectItems` in the lists e2e files. This is the same hydration-gap family as the hover-reveal pointer-event issue.

## Wait for content, not existence

Existence-check waits (`!!getElementById(x)`) break when an element changes from dynamically created to statically present in the fixture: the wait passes instantly on the empty shell, and the next `textContent` assertion fails.

Make the wait predicate overlap the assertion:

```ts
await waitFor(() => {
  let gate = document.getElementById('ae-confirm-gate')
  return !!gate && gate.textContent?.includes('Cancel Jane Doe?')
})
```

If you assert on `textContent`, wait on `textContent`.

## `t.waitFor()` polling assertions (#12224)

`t.waitFor(condition, { interval, timeout })` retries an assertion until it stops throwing or rejecting. Defaults are 50 ms between attempts and a 1 s overall deadline; the timeout error keeps the last failure as `cause`. It uses **real timers even when `t.useFakeTimers()` is active**, and it cancels when the test aborts or finishes.

```ts
await t.waitFor(() => {
  let status = container.querySelector('[data-save-status]')
  assert.equal(status?.textContent, 'Gespeichert')
})
```

The first successful return value wins — even `false` or `undefined` — so the callback must assert, not return a boolean. Do not pass an existing `waitFor(predicate)` helper's boolean predicate directly; it stops on the first `false`. Use `t.waitFor` for polling DOM assertions (`waitForDom` is retired); `nextDomMutation()` remains in `test/dom.ts` only for order-sensitive waits. E2E tests still use Playwright's `page.waitFor*`.

## Wait for the destination, not any matching element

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

## Mock an external HTTP service on port 0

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

## Deterministic waits: markers, MutationObserver, fake timers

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

## Pick the reproduction browser from the error message

`DOMException` messages are engine-specific. A report without a browser name still tells you where to reproduce:

- Firefox: `Node.insertBefore: Cannot insert a Text as a child of a Document`
- Chromium: `Failed to execute 'insertBefore' on 'Node': ...`

In the source case Chromium silently tolerated the malformed diff (only a 404 console warning) while Firefox threw — reproducing in the wrong engine chases a crash that does not happen there.

## `mockImplementationOnce` indexes are absolute, not "next pending"

The #12097 `.mock` controls on `t.mock.fn`/`t.mock.method` (preview release
`v0.0.20261216-main-55862949`) number one-shot overrides by absolute call index. Consecutive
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

## `t.mock.property()` and accessor spies (#12225)

`@remix-run/test` 1.1.0 adds Node-shaped property/accessor mocking:

- `t.mock.property(object, key, value?)` proxies a **configurable own data property** on a non-array object and tracks reads/writes (`accesses`, `accessCount()`, `mockImplementation(value)`, `mockImplementationOnce(value, onAccess?)`, `resetAccesses()`, `restore()`). Omitting `value` keeps the original; explicitly passing `undefined` replaces it with `undefined`. Functions are not supported.
- `t.mock.getter(object, key, getter?)` / `t.mock.setter(object, key, setter?)` replace one half of an accessor and preserve the paired half. The method forms are `t.mock.method(object, key, impl, { getter: true })` / `{ setter: true }`; the two flags cannot be combined.
- Target the prototype that owns a browser property's descriptor (e.g. `Navigator.prototype.onLine`), not the instance.
- `process.env` is not a `property()` target — Node rejects the accessor descriptor. Assign `process.env` directly and register restoration (e.g. `t.after`).
- Reading `.mock` on the returned proxy always returns the context, even if the target has a field with that name; read the original field from the original object.

App call sites: `app/ui/viewport-bootstrap.test.browser.tsx` (cookie getter/setter), `app/ui/appointments-new.test.browser.tsx` (scrollHeight/clientHeight getters + scrollTo method), and `app/ui/row-context-menu.test.ts` (fake `location.href` data property). Prefer them over manual descriptor save/restore when a test must flip a feature flag or spy on a getter.

## `t.useFakeTimers()` fakes `Date`, not just timers

Since preview release `0cab1903` (remix #12203) `t.useFakeTimers()` also fakes `Date`, `performance.now()`, `setImmediate()`/`clearImmediate()` and `AbortSignal.timeout()`, and it clears real timers on restore. Fake time starts at the Unix epoch (`0`), so a test that reads `Date.now()`/`new Date()` while the clock is active sees 1970 rather than the wall clock. Pass a start time when the code under test stamps or compares dates:

```ts
let timers = t.useFakeTimers({ now: new Date('2026-11-11T12:00:00Z') })
```

App call sites: `app/actions/lists/public/lists-autosave.test.browser.tsx` (item stamps) and `app/ui/toast.test.browser.tsx` both pass that `now`; the toast host's display/exit phases are plain `setTimeout` calls, and its entrance flip uses `requestAnimationFrame`.

## `AbortSignal.timeout()` can never fire in a test worker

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

## Run coverage in one `remix test` invocation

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

## WebKit is opt-in and skips `rel=prefetch` hints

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

## When to Use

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
