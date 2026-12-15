# Test Suite Isolation

Consolidated from: `parallel-test-interference.md`, `state-isolation-and-e2e-serve.md`. Each section keeps the original app seams and traps; vendor API detail stays in the installed guides and package READMEs.

## Parallel test interference via paginated views

**Source:** `remix-test-parallel-interference`  
**Extracted:** 2026-06-12  
**Context:** Removing dead test cleanup code after implementing ephemeral databases per test run. Some cleanup was still needed because parallel workers' data pushed assertions past a pagination page boundary.

**Updated:** 2026-09-27 — added the background-timer sweep failure mode; 2026-09-22 added the unscoped-`afterEach`-wipe failure mode; 2026-09-12 added the "fails in isolation too" fixture-determinism caveat.

### Problem

After switching to ephemeral databases per test run, removing all `after()` cleanup hooks caused a test to fail intermittently in the full test suite (but always pass in isolation). The test created offerings and checked they appeared on a paginated page. With `OFFERINGS_PAGE_SIZE=12`, data from parallel test workers' setups pushed the test's own data past the page limit.

Root cause: data created by parallel workers' `setupTestEnvironment()` calls accumulates in the shared ephemeral DB. When the total exceeds the page size, the test's assertion fails because its data isn't displayed on the first page.

```
Seed offerings:      5
Test helper setups:  5 (one per parallel test file)
Test-specific data:  2
                    ───
Total:              12  ← exactly at OFFERINGS_PAGE_SIZE boundary
```

### Solution

When removing test cleanup code after implementing ephemeral databases, verify each test file's assertions aren't sensitive to the total data volume on paginated pages:

1. **Diagnose by isolation:** Run the failing test file alone — if it passes, interference is the likely cause (but see the caveat below if it fails alone too)
2. **Count the data sources:** seed data + test helper data + test's own data + parallel workers' data ≤ page size?
3. **Fix options:**
   - **Keep cleanup for colliding data sources** — retain `after()` hooks only for tests that share paginated views
   - **Increase page size in test environment** — raise the limit so parallel data can't push past it
   - **Use unique filters** — scope assertions to specific identifiers instead of scanning the full page

#### Caveat: a shared-DB test can fail in isolation too

Passing in isolation is a strong interference signal, not the only cause of a shared-DB flake. If it fails alone, suspect a fixture that is not self-owned:

- **Unordered `LIMIT 1`** — `SELECT id FROM resources LIMIT 1` (no `ORDER BY`) picks an arbitrary row from a DB other suites have written to, so the picked row may not satisfy what the test asserts about it. Pick deterministically (`ORDER BY id`) and require the properties the test needs in the query (`JOIN … WHERE …`).
- **Seed rows are relative to today** — a filter test that relies on seeded weekday offerings (`Mon–Fri 8:00–18:00`) fails on weekends, once the default `day >= today` status window excludes every seeded row.

Fix by making the fixture self-owned: create the rows the assertion depends on and scope the assertion to identifiers the test owns (`rows.some(r => r.id === testId)`) instead of `rows.length >= 1` over a shared table. In the source case the pick became `JOIN offering_configs … ORDER BY r.id LIMIT 1` with an explicit throw when empty, and the filter test creates its own offering and filters by that resource's actual name.

#### An unscoped `afterEach` wipe deletes a parallel suite's live fixture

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

#### A background timer started from shared init sweeps the old row your test just inserted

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

## Remix 3 Test State Isolation and `t.serve` E2E Wiring

**Source:** App harness; primary API reference is the installed testing guide `node_modules/remix/guides/13-testing.md` — §"Isolate stateful app tests" and §"Test complete flows end to end".  
**Extracted:** 2026-09-26  
**Context:** Writing a `remix test` server/router test that shares session or database state, or an `*.test.e2e.ts` that drives the app through Playwright.

**Re-validated:** 2026-12-15 (guide chapter 13 re-audit at pin `v0.0.20261215-main-8c0f8106` / source `8c0f8106`; chapter changed at `eaa28493` only for its valid JPEG upload fixture, md5 `8af36435…`; previous audit 2026-11-15 at md5 `50f00986…`). Node adapter boundary harness added 2026-11-28 (`app/utils/server-boundary.test.tsx`).


### Problem

The guide describes the *shape* of the seams to use — a `createAppRouter(options)` factory, memory-backed session/DB/file storage, a `getResponseCookie` helper, and `createTestServer(router.fetch)` + `t.serve(...)`. This app already implements those seams under different names and on Postgres, so copying the guide's examples verbatim creates a second, divergent harness alongside the one every existing test uses.

### Solution

Use the guide for the pattern; use these app-owned modules for the implementation.

**Runner configuration and scripts (the guide's `remix test` section)**

- `package.json` `test` is a three-leg chain (`test:server` → `test:browser` → `test:e2e`) with per-boundary concurrency 6/3/2, not a single `remix test` (commit `58ed1f1`: one `remix test` at concurrency 6 oversubscribes CPU while Chromium+Firefox run and flakes debounce/`waitForFunction`-budgeted browser/e2e tests). `npm test` still covers all three types, but `npm test -- --type …` (or `--watch`) appends the flag to the **last** chained command only (`test:e2e`). Use `npm run test:server`, `test:browser`, `test:e2e` while developing (append `--watch` to one of those, e.g. `npm run test:server -- --watch`); use `npm run test:coverage` when coverage matters (it is the single `remix test` invocation, because the CLI only combines server/browser/e2e coverage maps within one run).
- Fast local paths: `npm run test:quick` runs typecheck + server + browser and skips e2e; `npm run test:e2e:chromium`/`test:e2e:firefox` run one Playwright project; `npm run test:e2e:parallel` spawns both projects as separate `remix test` processes through `scripts/run-e2e-projects.ts`. Each process creates its own ephemeral Postgres database, so the two projects do not share test rows and their wall times overlap. Keep e2e concurrency at 2 inside each process: a 2026-11-24 probe of 11 `app/actions/lists` e2e files passed Chromium at concurrency 2 (~87 s) but one `lists-sidebar-menu` test timed out at concurrency 4 (~62 s), so the shared database, not CPU, is the limiting resource. The split-project lists run completed both suites in ~101 s; on that same measurement a full `npm run test:e2e:parallel` run passed 62 files / 161 tests per project in ~592 s wall time (Chromium ~490 s, Firefox ~590 s) versus ~1033 s for the serial two-project run (the suite has since grown to 66 e2e files / 72 suites / 360 tests across Chromium + Firefox). Use `npm run test:parallel` for the full suite, `test:quick` for typecheck+server+browser, and per-project scripts plus targeted file paths during iteration.
- `remix.json` `test.exclude` is `["node_modules/**"]` (since 2026-11-26, commit `5325227`): Bun's glob follows pnpm's package symlinks, so without it the runner collected dependency tests (`pg-protocol`, `pino`, the remix CLI template). Do **not** add `tmp/**`: the CLI applies `--glob.exclude` to positional globs too, which would break the chapter-audit probe workflow (`remix test tmp/<probe>.test.ts`). Probes are gitignored and must be deleted after use — since `tmp/**` stays discoverable, any leftover probe joins the full suite (`tmp/prefetch-*.test.e2e.ts` and `tmp/debug-lists.test.ts` from 2026-11-22…24 silently inflated the 2026-12-15 run to 236 server / 68 e2e files). `test/utils.test.ts` §"test discovery hygiene" now fails the server suite when a `*.test*.{ts,tsx}` file remains under `tmp/`.
- `remix.json` `playwright.projects` names `["chromium", "firefox", "webkit"]`; the CLI filters the projects defined by `playwright.config.ts` against that list, so the default run still resolves only Chromium + Firefox (WebKit is defined only under `PLAYWRIGHT_WEBKIT=1`), and `test:webkit` / `test:mobile` pass an explicit `--project` that replaces the config list. An unknown name in the config list is harmless while other projects match; an explicit `--project` with no match exits with “No playwright projects found”.
- Tests keep **literal request paths** to pin the public URL contract and use `routes.*.href()` for redirect-target assertions; this is the app policy recorded in `remix3 § Server` → `references/remix3-route-wiring/route-relocation.md`, not a guide-13 omission.
- CI runs `pnpm test` (the three legs) after `pnpm typecheck`/`lint`/`format` and installs Chromium+Firefox with `playwright install --with-deps`; it does not enable `--coverage`, so the 80/80/70/80 thresholds are an on-demand gate (`npm run test:coverage`), not a CI gate.

**Router factory (the guide's `createAppRouter`)**

- `app/router.ts` exports `createNewappRouter(options?: { sessionCookie?: Cookie; sessionStorage?: SessionStorage })` — the production composition root, deliberately factory-only.
- Router tests import the shared instance from `app/test-router.ts` (`export const router = createNewappRouter()`, built once at module-eval), not a singleton from `app/router.ts`. This is the module boundary the guide recommends, just app-named.
- For per-test session isolation (the guide's memory-session recipe), pass the seam into the factory — `createNewappRouter({ sessionStorage: createMemorySessionStorage() })` — rather than mutating module state. The shared `app/test-router.ts` instance is the default when a suite only reads session state.

**Database state (the guide's SQLite `:memory:` recipe does not apply here)**

- This app is Postgres. `remix.json` wires `test.setup` to `test/setup.ts`: `globalSetup` creates a fresh `newapp_test_<timestamp>_<pid>` database, rewrites `DATABASE_URL`, resets the schema, and runs `initializeAppDatabase()`; `globalTeardown` closes the pool and drops the database.
- Tests reach the DB through the pool in `test/pool.ts`; per-suite `setupTestEnvironment()` / `teardownTestEnvironment()` helpers live in `app/actions/verwaltung/controller.test-utils.ts`. Rows a test creates still need its own cleanup — the ephemeral DB only bounds it per run, not per test (see `test-suite-isolation.md`).

**Cookie round-trip (the guide's `getResponseCookie`)**

`test/utils.ts` already provides what the guide builds by hand:

- `extractCookie(response)` — parses `Set-Cookie` with `SetCookie.from` (`remix/headers`) and returns `name=value`; not hard-coded to the `session=` prefix the guide's helper searches for.
- `createCsrfSession(url)` — GET, then extract the session cookie and the `_csrf` token from the rendered form.
- `createAuthCookieWithCsrf()` / `createAuthCookieWithCsrfForUser(email)` — mint an authenticated session cookie directly, skipping the GET + token-extraction round-trip.

Send them the same way as the guide: `router.fetch(url, { headers: { Cookie: adminCookie } })`.

**Node adapter boundary (`createRequestListener` + `onError`) needs a real HTTP server**

`router.fetch()` stops at the router: it never exercises `createRequestListener`'s `onError`/abort policy, which is where the app's generic 500 page and client-disconnect handling live. Build a raw listener with the same wrapper as `server.ts`:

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

- a throwing action → 500 HTML (`Serverfehler`), no exception detail in the body;
- a throwing root component → `router.fetch()` rejects and `render()`'s `onError` fires, and the adapter still answers 500;
- a client abort → the handler's `context.request.signal` aborts, cleanup settles, and `console.error`/`handleServerError` is not called.

`createServerHandler` expects a string client IP, not `createRequestListener`'s `ClientAddress` object: passing it directly stamps `X-Client-Ip` as `[object Object]` (typecheck rejects it). End each test by calling `server.closeAllConnections()` before `server.close(cb)` so a destroyed socket cannot hang teardown. Live guard: `app/utils/server-boundary.test.tsx` (2026-11-28).

**End-to-end (`t.serve` + `createTestServer`)**

- The app form uses an arrow adapter, not the guide's direct reference: `let page = await t.serve(await createTestServer((request) => router.fetch(request)))`. Every existing `*.test.e2e.ts` (e.g. `app/actions/lists/lists-client-ops.test.e2e.ts`, `app/actions/agent-events/agent-events-frame-redirect.test.e2e.ts`) uses this shape.
- Create the server inside the test, not in a suite-level `before`: `t.serve(...)` closes the server and page when each test ends, so a shared server is dead for the second test.
- `t.serve(...)` closes the server and page after the test; database or file fixtures created outside it still need their own cleanup.
- Both configured projects (chromium + firefox) run every e2e file; WebKit is opt-in via `PLAYWRIGHT_WEBKIT=1` / `npm run test:webkit`. Scope an assertion that Firefox cannot satisfy with `isFirefox(page)` from `test/utils.ts` rather than skipping the project, so the page-load smoke coverage survives.

## When to Use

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
