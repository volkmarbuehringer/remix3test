# Testing Methodology, Hygiene, and Isolation

**Consolidated:** 2026-12-17 from `testing-methodology.md`, `test-suite-isolation.md`.

Consolidated from: `testing-hygiene.md`, `e2e-boundary-audit.md`, `architecture-fitness-tests.md`, `rendered-html-conformance-html-validate.md`. Each section keeps the original app seams and traps; vendor API detail stays in the installed guides and package READMEs.

## Testing Hygiene (ad-hoc verification, crash stacks, HTML escaping)

**Source:** consolidated from `ad-hoc-verification-safety`, `playwright-capture-swallowed-exception-stack`, `remix3-html-amp-escaped-assertions`  
**Extracted:** 2026-08-30 … 2026-09-30  
**Context:** Test-writing and verification practices that prevent false positives, live-data damage, and blind debugging. For harness failures see `browser-test-authoring.md`; for state isolation see `testing-methodology.md`.

**Extended:** 2026-11-10 by the `/admin/uploads` PDF-export visual check

### Ad-hoc browser checks must not mutate the persistent database

Clicking through the running dev server is fine for read-only checks, but it shares the persistent `DATABASE_URL`. Exercising a destructive control to prove a behavior executes a real write.

The trap is the app's destructive controls (`clearAll` in `app/actions/lists/public/lists-client.tsx` and the sidebar delete forms): `✕ Alle löschen` opens the shared confirmation dialog, and accepting deletes every item and autosaves. A script that "reopens the menu and clicks confirm to test dismissal" performs a live delete.

Live destructive controls to avoid in ad-hoc checks:

- `/lists` overflow menu → `✕ Alle löschen`, `✕ Auswahl löschen`, `✔ Nur Erledigte löschen`
- row/sidebar delete forms (`data-confirm` → `ConfirmDelete`)

Instead:

1. **Prove the behavior non-destructively** — open the menu and dismiss via an outside click or `Escape`, or assert `details[open]`; never fire the action. See `lists-client-ops.test.e2e.ts` → "dismisses the overflow menu on outside click and Escape".
2. **Run destructive paths in the ephemeral test DB** — `t.serve(await createTestServer((request) => router.fetch(request)))` with self-seeded rows, deleted only in `finally` (`DELETE FROM lists WHERE id = $1`). See `testing-methodology.md`.
3. **Snapshot before touching a persistent DB** (row ids/counts), and avoid any click that can commit.
4. **Separate selection from mutation** — selection is often view-only and safe to automate.

### Screenshot a UI change from an ephemeral e2e run

To verify *how* a change looks (control placement, responsive wrap, dark mode), render the page from
a throwaway `*.test.e2e.ts` against the ephemeral test DB instead of clicking through the dev server
(§ above). Seed what the page needs, add the session cookie, screenshot at desktop and phone widths.
(`t.serve(createTestServer(...))` + cookie wiring: see `testing-methodology.md`.)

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

### Capture a stack swallowed by a crash card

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

### Rendered HTML escapes `&` in test assertions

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

### Probe upload endpoints with raw multipart and non-POST methods

**Extended:** 2026-12-15 by the §11 files-and-assets re-audit; 2026-12-27 by the §13 re-audit; 2026-12-29 by the §15 testing re-audit

The built-in `FormData`/`File` helpers hide two browser behaviors that upload handlers must handle:

- `new FormData().append('file', new File([], ''))` serializes without a `filename` parameter, while a browser sends an untouched `<input type="file">` as a file part with `filename=""`. A handler that rejects an empty filename as an unknown extension passes the helper-based test and still fails real users. Build a raw multipart body with `filename=""` to reproduce it.
- Route/middleware tests that only use `POST` miss root middleware running before route dispatch. When `formData({ uploadHandler })` is selected by pathname, a `PUT`/`PATCH`/`DELETE` to that pathname can run the storage handler before CSRF or route matching responds. Loop the unsafe methods and assert no row/file was written.

Use the real router stack, not a unit call to the handler, so pre-parse auth/origin gates and middleware ordering are exercised too. Keep the probe as a permanent regression when the bug is security- or browser-shape-sensitive.

- A no-row/no-file assertion alone cannot distinguish a pre-parse rejection from a post-parse 403 that stored bytes and then cleaned them up. To prove the parser never ran, spy on the storage seam and assert zero calls: `t.mock.method(db, 'transaction')` for the bytea route (see the invalid-`Referer` case in `app/actions/admin/uploads/controller.test.ts`), or `uploadFiles.set` for the filesystem route. Conversely, for write-then-cleanup bugs, assert the cleanup result (no surviving row/file) after the 403/405 and verify the storage seam *was* reached when that ordering is expected.

App guards: `app/actions/admin/uploads/controller.test.ts` and `app/actions/admin/uploadnew/controller.test.ts` (non-POST method matrix + raw `filename=""` multipart).

### Attribute a flaky e2e to the baseline before changing app code

Before spending a fix budget on a flaky e2e, reproduce it at the parent commit in a throwaway worktree: `git worktree add /tmp/opencode/bisect HEAD~2`, copy the project's `.env`, symlink `node_modules`, then run the single failing `*.test.e2e.ts` there 3×. Same failures at the baseline prove the flake predates the session's changes. Measure honestly: 5 repeat runs single-file, plus one batch at the suite's `--concurrency`. One green run under noise is not a fix. Keep the `.env` copy local to the scratch worktree — never quote secrets into skill text, commits, or logs.

E2E typing is not a flake class anymore: since #12294 the runtime keeps text/checkbox/radio edits made before a control hydrates and replays them as synthetic `input`/`change` after handlers bind. Do not add type-settle/retype loops or avoid `fill()` for that reason; if a typed value still fails a DB/derived assertion, re-read the pre-hydration replay path and confirm the entry binds its handler before diagnosing hydration.

### Audit a testing guide chapter against newly added tests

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

## E2E boundary audit: keep one e2e per real integration path

**Extracted:** 2026-11-12  
**Context:** A project has both browser tests (`*.test.browser.tsx`) and e2e tests

(`*.test.e2e.ts`). E2E is slower and flakier because it re-tests client behavior
through the full server/router/browser stack.

### Problem

An e2e suite grows by default: every new UI behavior gets an e2e case because the
existing e2e file already has setup. The suite then pays browser startup, SSR,
DB round-trips, and frame navigation for assertions that only need a DOM node,
a stubbed fetch, or a keyboard event. Flakes increase because each e2e case adds
more parallel server/DB/SSE load.

Browser tests are not automatically better. They are cheaper and more direct,
but they bypass real hydration, real frame navigation, and the real server. The
goal is not "move everything"; it is to place each failure mode at the cheapest
layer that can still catch it.

### Boundary inventory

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
| hover/pointer modality that `.click()`/`.focus()` cannot reproduce | e2e or a real-pointer browser test; see `browser-test-authoring.md` |

### Migration procedure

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

### Rules

- **Never weaken coverage to reduce a count.** The browser test must fail for
  the same regression, not merely assert a similar-looking DOM state.
- **One e2e per integration path.** Real server writes, frame navigation, file
  transfer, CSP, and SSE deserve an e2e; combinations of client states do not.
- **Use signals, not sleeps.** Wait for hydration markers, mutation responses,
  URL/content changes, or event promises. The deterministic-wait patterns are in
  `browser-test-authoring.md`.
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

### App evidence (2026-11-12)

- Current shape after the wait cleanup: ~1,030 browser tests vs 224 e2e tests.
- Retained e2e examples: lists autosave round trip, copy/merge/move persistence,
  PDF/zip downloads, CSP route matrix + report delivery, frame history
  replacement, real view-transition/scroll restoration.
- Browser-test candidates: sidebar menu dismissal/focus, page-size keyboard
  stepping/sync, list row menu actions, client-only autosave payloads, lazy-frame
  deferral, frame fallback/retry, error-card animation.
- The new coverage added during that cleanup was browser/unit only; no new e2e
  tests were added.

### App evidence (2026-12-29)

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

## Architecture fitness tests (invariants the type system can't enforce)

**Extracted:** 2026-11-29  
**Context:** Several app conventions are enforced by prose only — the route

contract's mutation→GET twin rule, the `app/data` leaf direction, and the
single-source navigation labels. Each now has a server-side test under `app/`,
run by the `test:server` leg, that derives its universe from source instead of a
hand-maintained list.

### Problem

An invariant stated only in a comment or in `AGENTS.md` compiles, passes
`remix doctor`, and fails silently the first time someone adds the next route,
import, or nav entry. The route contract is the concrete case: a frame-targeted
form commits its action path as the frame `src` (see
`remix3-frame-cliententry/frame-navigation.md`), so every mutation
route needs a same-path GET twin. The app had 13 `*Resolve` routes added
one-by-one with a prose comment per site, and four `verwaltung.offerings` paths
(`PUT`/`DELETE /:id`, `POST /config`, `POST /week`) were still missing theirs — a
reload of a saved offering 404'd.

### The tests and what each owns

| Test | Invariant | Failure it prevents |
| --- | --- | --- |
| `app/route-contract.test.ts` | Every unsafe leaf (POST/PUT/PATCH/DELETE) has a same-path GET/ANY leaf or a self-cleaning exemption; each method+path pair is registered once; nav entries point at registered GET routes; breadcrumb labels key real paths | A mutation path that 404s on a frame reload; a shadowed duplicate route; a sidebar link that 404s |
| `app/layering.test.ts` | `app/data` never imports `ui`/`actions`/`middleware`/`router`; `ui` and `assets` reach action code only through `public/`; `utils` ↛ `ui`; middleware ↛ `actions`/`router` | An inverted dependency that only fails at asset-build time (or creates the `AppContext` cycle) |
| navigation registry (in `route-contract.test.ts`) | Sidebar label == breadcrumb label for the same href; unique nav ids; label keys are real routes or parent paths | A renamed page whose breadcrumb silently keeps the old wording |

The layering scan covers 540 production modules / 2,252 relative imports in ~30 ms; none of
the three needs a database, though the global test setup still runs.

### The shape that works here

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

### Transport taxonomy for route-contract exemptions

| Kind | Evidence at the call site | Why no GET twin |
| --- | --- | --- |
| `native-form` | plain `<form method="POST">`, `data-rmx-document`, or JS `form.submit()` — **no `data-rmx-target`** | the browser performs a document POST; the PRG redirect sets the next address |
| `client-fetch` | `fetch`/`sendBeacon`/`EventSource` in a clientEntry | the action path is never an address |
| `machine-endpoint` | JSON/token/webhook/CSP-report response | never rendered as a page |
| `no-submit-site` | no reference in `app/ui`/`app/assets` | nothing can commit the path; flag it for deletion |

The reliable signal is the form's **`data-rmx-target`**: only an intercepted form
commit sets `topFrame.src` to the action path (`component/src/runtime/frame.ts`,
`getSourceElementNavigation`).

### Resolver drift guard (SSR equivalence)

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

### When not to use

- Style/preference rules — encode those as lint rules instead.
- Rules already enforced by the type system, `router.map()` startup throws, or
  asset `allowFiles` (a test would duplicate the failure, not surface it).
- A one-off migration check — a script is enough.

## Rendered-HTML Content-Model Conformance (html-validate)

**Applies to:** html-validate 11.30.0 (devDependency), Remix 3 server tests.
See `.htmlvalidate.json`, `app/html-conformance.test.ts`.

### Why

`remix-a11y/no-nested-interactive` (`scripts/oxlint-plugins/no-nested-interactive-plugin.ts`)
only walks literal JSX in app source. A component prop (`<a>{children}</a>`) or a raw
`remix/html-template` string bypasses it. Validating the actual `router.fetch(...)`
response with `element-permitted-content` closes the gap (bug class 553bbc4, 0bd7076).

### Config and API (verified against the installed types)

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

### Frame `<head>` artifacts

The render runtime streams scoped styles as an inline `<head>` block right after the
`<!-- rmx:f:HASH -->` frame marker, so html-validate reports `<head>` under a body
element. Strip every head block — only body content models are in scope:

```ts
let documentHtml = html.replace(/<head>[\s\S]*?<\/head>/g, '')
```

### Shape of the test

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

### What it caught

- `<h2>` inside the admin `NavCard` `<span>` (fixed: `<div>`).
- `ConnectionIndicator`'s inline `<style>` inside its `<div>` (fixed: `sse-pulse`
  keyframes moved to the document shell in `app/ui/document.tsx`).

### Cross-reference

`remix3-rendering-ui/rendering-ui.md` owns the `<a><button>` bug
class and the `buttonLink()` fix; this check is additive to the AST rule.

## When to Use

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

## Test Suite Isolation

Consolidated from: `testing-methodology.md`, `state-isolation-and-e2e-serve.md`. Each section keeps the original app seams and traps; vendor API detail stays in the installed guides and package READMEs.

### Parallel test interference via paginated views

**Source:** `remix-test-parallel-interference`  
**Extracted:** 2026-06-12  
**Context:** Removing dead test cleanup code after implementing ephemeral databases per test run. Some cleanup was still needed because parallel workers' data pushed assertions past a pagination page boundary.

**Updated:** 2026-09-27 — added the background-timer sweep failure mode; 2026-09-22 added the unscoped-`afterEach`-wipe failure mode; 2026-09-12 added the "fails in isolation too" fixture-determinism caveat.

#### Problem

After switching to ephemeral databases per test run, removing all `after()` cleanup hooks caused a test to fail intermittently in the full test suite (but always pass in isolation). The test created offerings and checked they appeared on a paginated page. With `OFFERINGS_PAGE_SIZE=12`, data from parallel test workers' setups pushed the test's own data past the page limit.

Root cause: data created by parallel workers' `setupTestEnvironment()` calls accumulates in the shared ephemeral DB. When the total exceeds the page size, the test's assertion fails because its data isn't displayed on the first page.

```
Seed offerings:      5
Test helper setups:  5 (one per parallel test file)
Test-specific data:  2
                    ───
Total:              12  ← exactly at OFFERINGS_PAGE_SIZE boundary
```

#### Solution

When removing test cleanup code after implementing ephemeral databases, verify each test file's assertions aren't sensitive to the total data volume on paginated pages:

1. **Diagnose by isolation:** Run the failing test file alone — if it passes, interference is the likely cause (but see the caveat below if it fails alone too)
2. **Count the data sources:** seed data + test helper data + test's own data + parallel workers' data ≤ page size?
3. **Fix options:**
   - **Keep cleanup for colliding data sources** — retain `after()` hooks only for tests that share paginated views
   - **Increase page size in test environment** — raise the limit so parallel data can't push past it
   - **Use unique filters** — scope assertions to specific identifiers instead of scanning the full page

##### Caveat: a shared-DB test can fail in isolation too

Passing in isolation is a strong interference signal, not the only cause of a shared-DB flake. If it fails alone, suspect a fixture that is not self-owned:

- **Unordered `LIMIT 1`** — `SELECT id FROM resources LIMIT 1` (no `ORDER BY`) picks an arbitrary row from a DB other suites have written to, so the picked row may not satisfy what the test asserts about it. Pick deterministically (`ORDER BY id`) and require the properties the test needs in the query (`JOIN … WHERE …`).
- **Seed rows are relative to today** — a filter test that relies on seeded weekday offerings (`Mon–Fri 8:00–18:00`) fails on weekends, once the default `day >= today` status window excludes every seeded row.

Fix by making the fixture self-owned: create the rows the assertion depends on and scope the assertion to identifiers the test owns (`rows.some(r => r.id === testId)`) instead of `rows.length >= 1` over a shared table. In the source case the pick became `JOIN offering_configs … ORDER BY r.id LIMIT 1` with an explicit throw when empty, and the filter test creates its own offering and filters by that resource's actual name.

##### An unscoped `afterEach` wipe deletes a parallel suite's live fixture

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

##### A background timer started from shared init sweeps the old row your test just inserted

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

### Remix 3 Test State Isolation and `t.serve` E2E Wiring

**Source:** App harness; primary API reference is the installed testing guide `node_modules/remix/guides/15-testing.md` — §"Isolate stateful app tests" and §"Test complete flows end to end".  
**Extracted:** 2026-09-26  
**Context:** Writing a `remix test` server/router test that shares session or database state, or an `*.test.e2e.ts` that drives the app through Playwright.

**Re-validated:** 2026-12-29 (guide chapter 15 re-audit at pin `v0.0.20261221-main-9ab112e2` / source `9ab112e2`; the chapter was renumbered from `13-testing.md` at #12585 and its introduction tightened at #12597, md5 `f6da726ccd671f57d8b50d60d59f17e8`; previous audit 2026-12-15 at `8c0f8106` md5 `8af36435…`). Node adapter boundary harness added 2026-11-28 (`app/utils/server-boundary.test.tsx`).

#### Problem

The guide describes the *shape* of the seams to use — a `createAppRouter(options)` factory, memory-backed session/DB/file storage, a `getResponseCookie` helper, and `createTestServer(router.fetch)` + `t.serve(...)`. This app already implements those seams under different names and on Postgres, so copying the guide's examples verbatim creates a second, divergent harness alongside the one every existing test uses.

#### Solution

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
- Tests reach the DB through the pool in `test/pool.ts`; per-suite `setupTestEnvironment()` / `teardownTestEnvironment()` helpers live in `app/actions/verwaltung/controller.test-utils.ts`. Rows a test creates still need its own cleanup — the ephemeral DB only bounds it per run, not per test (see `testing-methodology.md`).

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

### When to Use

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
