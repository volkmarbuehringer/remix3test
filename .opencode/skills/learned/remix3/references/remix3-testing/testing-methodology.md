# Testing Methodology and Hygiene

Consolidated from: `testing-hygiene.md`, `e2e-boundary-audit.md`, `architecture-fitness-tests.md`, `rendered-html-conformance-html-validate.md`. Each section keeps the original app seams and traps; vendor API detail stays in the installed guides and package READMEs.

## Testing Hygiene (ad-hoc verification, crash stacks, HTML escaping)

**Source:** consolidated from `ad-hoc-verification-safety`, `playwright-capture-swallowed-exception-stack`, `remix3-html-amp-escaped-assertions`  
**Extracted:** 2026-08-30 … 2026-09-30  
**Context:** Test-writing and verification practices that prevent false positives, live-data damage, and blind debugging. For harness failures see `test-harness-gotchas.md`; for state isolation see `test-suite-isolation.md`.

**Extended:** 2026-11-10 by the `/admin/uploads` PDF-export visual check

### Ad-hoc browser checks must not mutate the persistent database

Clicking through the running dev server is fine for read-only checks, but it shares the persistent `DATABASE_URL`. Exercising a destructive control to prove a behavior executes a real write.

The trap is the app's two-step arm/confirm control (`clearAll` in `app/actions/lists/public/lists-client.tsx`): the first click arms (`clearArmed = true`, label flips to "Wirklich alle löschen?") and starts a 4s timer; a second click within the window deletes every item and autosaves. A script that "reopens the menu and clicks confirm to test dismissal" performs a live delete.

Live destructive controls to avoid in ad-hoc checks:

- `/lists` overflow menu → `✕ Alle löschen`, `✕ Auswahl löschen`, `✔ Nur Erledigte löschen`
- row/sidebar delete forms (`data-confirm` → `ConfirmDelete`)

Instead:

1. **Prove the behavior non-destructively** — open the menu and dismiss via an outside click or `Escape`, or assert `details[open]`; never fire the action. See `lists-client-ops.test.e2e.ts` → "dismisses the overflow menu on outside click and Escape".
2. **Run destructive paths in the ephemeral test DB** — `t.serve(await createTestServer((request) => router.fetch(request)))` with self-seeded rows, deleted only in `finally` (`DELETE FROM lists WHERE id = $1`). See `test-suite-isolation.md`.
3. **Snapshot before touching a persistent DB** (row ids/counts), and avoid any click that can commit.
4. **Separate selection from mutation** — selection is often view-only and safe to automate.

### Screenshot a UI change from an ephemeral e2e run

To verify *how* a change looks (control placement, responsive wrap, dark mode), render the page from
a throwaway `*.test.e2e.ts` against the ephemeral test DB instead of clicking through the dev server
(§ above). Seed what the page needs, add the session cookie, screenshot at desktop and phone widths.
(`t.serve(createTestServer(...))` + cookie wiring: see `test-suite-isolation.md`.)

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

**Extended:** 2026-12-15 by the §11 files-and-assets re-audit

The built-in `FormData`/`File` helpers hide two browser behaviors that upload handlers must handle:

- `new FormData().append('file', new File([], ''))` serializes without a `filename` parameter, while a browser sends an untouched `<input type="file">` as a file part with `filename=""`. A handler that rejects an empty filename as an unknown extension passes the helper-based test and still fails real users. Build a raw multipart body with `filename=""` to reproduce it.
- Route/middleware tests that only use `POST` miss root middleware running before route dispatch. When `formData({ uploadHandler })` is selected by pathname, a `PUT`/`PATCH`/`DELETE` to that pathname can run the storage handler before CSRF or route matching responds. Loop the unsafe methods and assert no row/file was written.

Use the real router stack, not a unit call to the handler, so pre-parse auth/origin gates and middleware ordering are exercised too. Keep the probe as a permanent regression when the bug is security- or browser-shape-sensitive.

App guards: `app/actions/admin/uploads/controller.test.ts` and `app/actions/admin/uploadnew/controller.test.ts` (non-POST method matrix + raw `filename=""` multipart).

### Attribute a flaky e2e to the baseline before changing app code

Before spending a fix budget on a flaky e2e, reproduce it at the parent commit in a throwaway worktree: `git worktree add /tmp/opencode/bisect HEAD~2`, copy the project's `.env`, symlink `node_modules`, then run the single failing `*.test.e2e.ts` there 3×. Same failures at the baseline prove the flake predates the session's changes. Measure honestly: 5 repeat runs single-file, plus one batch at the suite's `--concurrency`. One green run under noise is not a fix. Keep the `.env` copy local to the scratch worktree — never quote secrets into skill text, commits, or logs.

E2E typing is not a flake class anymore: since #12294 the runtime keeps text/checkbox/radio edits made before a control hydrates and replays them as synthetic `input`/`change` after handlers bind. Do not add type-settle/retype loops or avoid `fill()` for that reason; if a typed value still fails a DB/derived assertion, re-read the pre-hydration replay path and confirm the entry binds its handler before diagnosing hydration.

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
| a native `<select>` change in Firefox that Playwright synthetic events miss | keep an e2e smoke, scope mutation assertions to Chromium |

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
  `test-harness-gotchas.md`.
- **Keep pointer-modality cases honest.** `.click()` never sets `:hover`; a
  browser test can pass where a real mouse fails. Keep the real pointer path in
  e2e when hover/focus reveal is the behavior under test.
- **Firefox native selects are special.** `page.selectOption()` may not reach a
  remix change handler in Firefox; keep a Firefox smoke and scope mutation
  assertions to Chromium when needed.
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

### App evidence (2026-12-15)

`docs/e2e-boundary-inventory.md` records 66 e2e files / 70 suites / 356 tests
(178 per Playwright project), 88 browser files / 141 suites / 1,382 tests, and
235 server files / 405 suites / 2,602 tests (2,600 pass, 1 skipped, 1 todo)
after deleting three stale throwaway probes under `tmp/` that default discovery
had been running (server 236 files / e2e 68 files before cleanup; guarded by
`test/utils.test.ts` §"test discovery hygiene"). The 20 e2e files added after the 2026-11-12 audit remain
one-per-integration-boundary: real prefetch/claim HTTP (`admin-nav-prefetch`,
`lists-sidebar-prefetch`), real post-hydration frame GETs with an external
stub (`admin-users-filter-autocomplete`, `client-grid-filter-autocomplete`,
`lists-sidebar-autocomplete`, `verwaltung/offerings-filter-autocomplete`),
real SSE/frame refreshes (`notifications-live`, `toast-frame-survival`),
real SSR/pointer/viewport contracts (`grid-floating-actions`,
`admin-row-actions-overlay`, `offerings-row-menu`, `resources-ux`,
`offering-configs-ux`, `header-tooltip`, `icon-affordance-labels`,
`root-error-handling`), and document-shell structure (`overlay-root`,
`toast-host`, `settings-flash-announcement`, `lists-malformed-payload`).
Client-state cases stay in `*.test.browser.tsx`.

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
`remix3-frame-cliententry/frame-form-action-get-route.md`), so every mutation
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

The layering scan covers 500 production modules / 2,052 relative imports in ~30 ms; none of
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

**Applies to:** html-validate 11.29.0 (devDependency), Remix 3 server tests.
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

`remix3-rendering-ui/first-party-ui-blocks.md` owns the `<a><button>` bug
class and the `buttonLink()` fix; this check is additive to the AST rule.

## When to Use

- You are about to verify a UI change against the running dev server and the path includes a delete/reset/confirm control.
- A control arms on the first click and confirms on the second; a scripted double-click is a live delete.
- A crash card hides the real exception stack from `pageerror`/console.
- An assertion on an `href`/`action`/query string in rendered HTML fails unexpectedly.
- You need a screenshot to check a UI change's placement or responsive layout without touching the
- The e2e suite is slow or flaky and many cases only assert client behavior.
- A new UI behavior is about to be added as another e2e case by default.
- You need to decide whether a failing test belongs in browser or e2e before
- You are auditing an existing suite for duplicated coverage.
- An invariant is enforced by comments, `AGENTS.md`, or reviewer memory; a new
- A workaround keeps being re-applied per site (`*Resolve`, `data-rmx-target`
- A derived registry replaces parallel lists (labels, nav, frame targets).
- A rendered page needs content-model validation (`<a><button>`, `<h2>` in `<span>`, `<style>` in `<div>`).
