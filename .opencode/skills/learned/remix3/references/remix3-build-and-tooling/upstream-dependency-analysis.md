# Upstream Dependency Change Impact Analysis

**Source:** `remix-upstream-dependency-analysis`

**Extracted:** 2026-07-10
**Re-validated:** 2026-12-19 against preview release `v0.0.20261218-main-b6da231c` / source `b6da231c`; the retained-tarball and `github:…#preview/main&path:` flows below are historical.
**Context:** A project pins a dependency to a preview build — `remix-run/previews` release asset tarballs since #12174, retained `t/<sha>/<pkg>.tgz` tarballs since #12126, or the old `github:owner/repo#branch&path:subdir` layout — and upstream commits land. Need to determine whether updating the dependency would break the project.

## Problem

When a dependency is pinned to a GitHub branch (e.g. `"remix": "github:remix-run/remix#preview/main&path:packages/remix"`) or to preview release/tarball URLs, upstream changes are opaque — a floating `npm update`/`pnpm update` fetches the branch tip, while a release pin silently ages and its assets can be pruned. You need to know:

- What commits landed upstream
- Whether any of them change APIs your project uses
- Whether updating would introduce breakage

## Solution

Trace the chain from upstream changes to project impact:

1. **Find the pinned build** in the lockfile:
   - current release pin: `https://github.com/remix-run/previews/releases/download/<tag>/<pkg>.tgz`
   - historical retained-tarball pin: `https://raw.githubusercontent.com/remix-run/remix/preview/main/t/<source-sha-8>/<pkg>.tgz`
   - old branch pin (historical): `https://codeload.github.com/.../<build-commit>#path:...`

2. **Fetch upstream changes** and compare. For a release pin, extract the
   8-hex source suffix from the tag (the release body also links the full
   commit) and use the source commit; the GitHub commits API accepts the short
   SHA:
   ```bash
   git fetch upstream-branch
   git log <pinned-source>..origin/<branch>
   ```

3. **Diff the relevant source** between pinned and latest:
   ```bash
   git diff --stat <pinned-source>..<latest-source> -- packages/<dep>/
   ```
   For an old tarball that is no longer installed, extract it
   (`tar -xzOf <pkg>.tgz package/src/...`) or diff from a clone.

4. **Check each changed API** against your codebase:
   ```bash
   grep -r "affectedApi|changedFunction" app/
   ```

4b. **Audit code that shadows a changed vendor default.** If the app replaces a default the changed package exports (`run({ resolveFrame })` shadows `defaultResolveFrame`), the upstream fix never reaches it — diff the override against the new default and port the change. #11938 changed `getRequestBody` in `packages/component/src/runtime/run.ts` and `packages/spa/src/lib/spa.ts`; `app/assets/frame-response.browser.tsx` had to be re-synced by hand. Since #12249 the default itself is exported: prefer `defaultResolveFrame(src, options, { fetch, commit })` over copying its request/redirect/stream logic. The `fetch` callback can return a cached `Response` (the one-shot warm-cache case) and `commit` wraps rendering for view transitions; the callback is keyed by response identity, so return that response unchanged. **The app now takes this path**: `frame-response.browser.tsx` delegates request construction and keeps only the `fetch` override (`X-Agent-Prefill`, `cache: 'no-store'`) plus `classifyFrameResponse`; `frame-prefetch.browser.ts` delegates to `defaultPrefetch` and keeps only its `fetch`/`processFrame` overrides. The shadowed-default audit therefore no longer covers request encoding or prefetch parsing — re-check the **policy diffs** (`classifyFrameResponse` outcomes, prefill one-shot semantics, asset-hint rules) on a bump. A `defaultResolveFrame` rejection (5xx/non-HTML 3xx/4xx) happens *before* the app sees the response and carries only status/statusText; the app captures the response in its `fetch` override and reclassifies it. Do not parse the error message.

    Overrides can be **partial**. `run({ prefetch })` replaces only the fetch function; `startPrefetching(signal, override)` still installs the intent/viewport listeners and calls that override. That is why #12256/#12286's viewport scroll-settle and hidden-tab pause reached this app even though `prefetchFrame()` delegates to `defaultPrefetch` and only overrides its `fetch`/`processFrame` hooks. Map the listener/observer half separately from the overridden function. Observer behavior must be verified against the real `run()` — `render()` never boots the prefetch listeners, so it needs an e2e case (`app/actions/admin/admin-lists-prefetch.test.e2e.ts`, `app/actions/client/clients-prefetch.test.e2e.ts`).

4c. **Prefer a new vendor built-in over an app-owned workaround — but audit the gaps.** When a bump adds a first-party implementation of something the app built itself, grep production call sites before keeping the workaround. Custom options exercised only by the workaround's own tests are not requirements. Compare the remaining gaps — observer margins, event semantics, fallback requirements, named-frame behavior — migrate only the production usage, then delete the workaround and its unit/browser tests, keeping one app-level integration e2e for the wiring. This removes the old client entry/import map/serialized-props cost instead of layering two implementations.

    Example: #12229's `<Frame loading="lazy">` replaced the then-removed custom `LazyFrame`. The custom `rootMargin`/`pauseAnimationsWhenInactive` options had no production call sites, so the 204-line entry and its 331-line browser suite were deleted; `lazy-frames.test.e2e.ts` still guards the deferral contract. A smaller scoped `app/ui/lazy-frame.browser.tsx` was later reintroduced (2026-12-08) only for the recent-activity fan-out where a list would otherwise mount a Frame and `FrameFallback` per row; the built-in `loading="lazy"` remains the default. Preserve app-specific traps the built-in does not encode — here `name` remains load-bearing for the sub-frame 401 path.

5. **Verify with typecheck + tests:**
   ```bash
   npm run typecheck
   npm test
   ```

**Blame triage:** before blaming a bump for a failing test, prove it — see § When a bump breaks a test.

## When a bump breaks a test {#regression-triage}

**Reproduce on both pins before reading any source.** pnpm keeps the previous pin's virtual-store tree (§"Keep the lock" in `docs/pnpm-remix-preview-installs.md`), so the old build is still on disk. Repoint the top-level `remix` link — its own `node_modules/@remix-run/*` symlinks pull in the whole old tree — rerun the failing test, then restore it:

```bash
ORIG=$(readlink node_modules/remix)
ln -sfn .pnpm/remix@<old-pin-dir>/node_modules/remix node_modules/remix
NODE_ENV=test node node_modules/remix/dist/cli-entry.js test <file> --only '<test name>'
ln -sfn "$ORIG" node_modules/remix && readlink node_modules/remix   # must be the current pin
```

Old/new flips the result → the bump introduced the change; identical on both → app-side. Restore the link before doing anything else: any test run in the window silently uses the old build, and a forgotten link makes later debugging lie.

**Pick the old pin's dir.** `ls -d node_modules/.pnpm/remix@*` prints each pin's tag prefix (long names are truncated after ~55 chars with a hash). For a package whose own dir name lost the tag (`@remix-run+component@…v0.2026111_<hash>`), resolve it through a pin's tree: `readlink -f node_modules/.pnpm/remix@<dir>/node_modules/@remix-run/component`.

**Get the commit range.** `curl -sS https://api.github.com/repos/remix-run/remix/compare/<old>...<new>` lists commits and touched files; run it in one shell call into `node -e`. The JSON exceeds the `web_fetch` 100 KB cap and comes back truncated (invalid JSON). A package whose `src`/`dist` are identical but whose `package.json` dependency URLs changed has no source delta — don't report it as touched.

**Diff the installed trees without erasing the result.** Every `diff -rq` line contains `/node_modules/`, so `diff -rq … | grep -v node_modules` drops *all* of them and reads as "no diff" — in this repo it hid the `render-middleware` and `fetch-router` changes behind the #12153 regression. Use `diff -rq --exclude=node_modules <old>/src <new>/src`, or resolve both with `readlink -f` and don't filter.

**Then diff the runner:** `git diff --stat <old> <new> -- packages/test packages/cli`. If that subsystem is unchanged and both pins reproduce the failure, the regression is app-side — the `document.dispatchEvent` failure here predated the bump.

**Classify it in the pin record.** A patch changeset plus README/guide wording is still a compatibility change for apps that relied on timing: #12153 makes `render()` complete the shell before returning, which turned an accidental ordering (the session save cleared the flash before an inlined frame read it) into a duplicate banner. Fix the implicit dependency rather than pinning back, and record old→new behavior in `docs/remix-pin-history.md` plus the owning learned delta.

**Close the docs/regression loop after the bump lands.** A green install does not finish the bump:

- `refreshPinDocs()` now refreshes the mechanical `Current range summary: N commits.` count alongside the `Current pin` endpoint; the prose bullets below it stay editorial. If `update:remix -- --verify` still aborts at `analysis doc check`, fix the line shape or the `Current install`/`Current pin` fields named in the error, then rerun `npm run update:remix -- --verify` — no reinstall is needed.
- Re-grep version-pinned line anchors in learned deltas for every touched package. Line numbers drift even when behavior and exports do not:
  ```bash
  grep -RIn --exclude-dir=node_modules \
    -E '@remix-run/assets[^` ]*:[0-9]+|asset-server\.(ts|js):[0-9]+' \
    .opencode/skills/learned
  ```
  Re-locate the exact error string or symbol in the installed `src/` and `dist/` trees. #12469 moved the HMR fingerprint guard from `dist/lib/asset-server.js:820` to `:811` and `src/lib/asset-server.ts:1334` to `:1342`.
- Add a focused regression test for any new observable contract. #12469 added `Content-Length` on asset `200`/`HEAD` responses and `Cache-Control` on `304`; `app/assets.test.ts` now checks emitted byte length, HEAD parity, and the 304 cache-policy echo.
- **Test the reachable seam when the upstream path is not reachable.** A vendor fix can be real while the app cannot reproduce its exact trigger: `fetch` strips `#fragment`, the fixed signal is internal, or the event only fires in a private runtime branch. Do not force an e2e that navigates away or asserts a vacuous outcome. Identify the app-owned boundary that carries the state (a response header, frame handle, resolver override, or abort signal) and pin that boundary; if the runtime contract itself is the subject, add a browser test with the synthetic `Response`/URL shape the runtime accepts (see the vendor model tests) and record why the e2e is unreachable. In the `d0a8767a` bump, the hash-redirect e2e was unreachable because `defaultResolveFrame`'s `fetch` drops fragments; `app/middleware/frame-redirect.test.ts` pins `X-Remix-Redirect-To` carrying the hash, while the runtime redirect path stays covered by the vendor model test.
- Diff every file the app forked from the CLI template when `@remix-run/cli` moves. The app owns `hmr.ts`, whose startup/shutdown is a manual port of `template/hmr.ts` with app-only divergences (`HOST`, `createHmrFetch` timeout, and same-origin fetch-mode event mounting instead of a separate `hmrEventServer`), so template fixes never install with the pin. Compare `node_modules/.pnpm/@remix-run+cli@*/node_modules/@remix-run/cli/template/hmr.ts` against `hmr.ts`; #12472 is the current example (listen before `run()`, optional runner on shutdown), `hmr-startup.test.ts` guards the ordering, and `hmr.bun.ts` follows the same shape with `@remix-run/bun-hmr`.
- Keep `docs/remix-pin-history.md` insertable: all dated entries must stay above `**Pin history (newest first).**`, with the newest table row below the table header. Without that marker, `insertPinHistoryEntry()` appends the next entry after the table instead of into the history section.

Key focus areas when reviewing diffs:
- **New opaque types** — classes hiding previously public internals (e.g. `RoutePattern` making `.pathname` opaque)
- **Changed default behavior** — cookie codecs, encoding, serialization
- **New runtime validation** — a helper that now throws on invalid input can turn an existing unchecked `as` cast at a boundary into a 500; audit the cast adapters that feed it before updating (see `typescript-gotchas` → `dev-gotchas/references/typescript-gotchas/testable-imports-and-adapters.md`)
- **New features** — generally safe but may need opt-in adoption
- **Renamed exports** — look for `renamed|moved|deleted` in changelogs

## Current pin and history

Current install: `remix` 3.5.0 / `@remix-run/ui` 0.16.0 / `@remix-run/component` 1.5.0 / `component-hmr` 1.1.0 at preview release `v0.0.20261221-main-9ab112e2` (source `9ab112e2`). The two `package.json` specs are the release asset URLs; the lock has 282 release tarball refs at that tag.

Current pin: `4d083615` → `9ab112e2` (1 commit).

Current range summary: 1 commit.

- **#12330** (`fetch-router`, `remix` guides/READMEs): adds opt-in `errorHandler(error, context)` to `createRouter()` for errors thrown by route actions, action middleware, `defaultHandler`, and custom matchers; it runs inside router middleware and its response passes back through the normal middleware pipeline. Errors from router middleware, aborted requests, and `errorHandler` itself still reject `router.fetch()`. Also fixes stored `defaultHandler` typing with `NoInfer`, refreshes the fetch-router README, and updates guides 02/03/14 plus `INDEX.md` ranges.
- Installed-tree diff: all 282 lock refs move to `v0.0.20261221-main-9ab112e2`; package versions are unchanged (`remix` 3.5.0 / `@remix-run/ui` 0.16.0 / `@remix-run/component` 1.5.0 / `component-hmr` 1.1.0). Of 56 installed package trees, 19 are byte-identical, 35 differ only in `package.json` asset URLs, `fetch-router` changes 6 files (`src`/`dist` `lib/router.*` and `README.md`), and `remix` changes 6 files (`INDEX.md`, guides 02/03/14, `src/fetch-router/README.md`). No other runtime `src`/`dist` files changed.

App state: prefetch/resolve hooks delegate to the vendor defaults (`app/assets/frame-response.browser.tsx`, `app/assets/frame-prefetch.browser.ts`). `run({ prefetch })` in `app/assets/entry.tsx` calls the app's `prefetchFrame()`, which delegates to `defaultPrefetch(src, options, { fetch, processFrame })`; the #12552 listener and named-frame lifecycle fixes therefore reach the app without production wiring. The app's `fetch` override deliberately deletes `init.signal` and checks `callerSignal.aborted` before caching, so a target-unmount caller abort prevents a stale warm from being claimed while keeping the shared response body readable for a navigation that is already consuming it (#12277 guard). The #12553/#12546 mixin and abort paths are exercised by the app's `on()` handlers, `ref()` callbacks, `handle.signal` abort listeners, and custom `createMixin()` (`app/actions/lists/public/lists-drag-mixin.ts`, now returned by `ListsDragController[toMixin]()`); both changes are internal (allocation and retention) and behavior-compatible, so no production wiring or guard is required. The #12567 `toMixin`/`Mixable` protocol is adopted by `ListsDragController` (`app/actions/lists/public/lists-drag.ts`): the stateful class is constructed once in `ListsClient` and passed directly as `ListsView.drag: Mixable<HTMLElement>`; its `[toMixin]()` returns the browser-only host-wiring descriptor, and `wireListsDragHost` stays exported for the browser guard. The scoped admin-lists grid ⇄ editor swap uses the commit hook; no production code passes a `clientEntry()` as a prop/child, uses `handle.context` from serialized props, or builds `css()` at-rules through descriptors; `SuperHeaders` call sites assign typed headers and replace `setCookie` arrays rather than using the removed traps; `server.ts` starts through `serve()`; browser tests use `t.waitFor()` and property/accessor mocks. The #12524 autocomplete change is additive: the app imports `@remix-run/ui/autocomplete` in `app/ui/appointment-title-autocomplete.browser.tsx`, `app/ui/filter-autocomplete.browser.tsx`, and `app/actions/lists/public/lists-view.tsx` (controlled values resynced from `defaultValue` across frame reloads), imports no `@remix-run/ui/popover` directly, and passes no `ignoreOutsideClick` option, so no production wiring change is required. The #12535 change is docs-only: the app already emits one shared `@layer rmx` block and keeps `!important` only on the documented load-bearing overrides, so the corrected guide now matches the installed runtime and app behavior; no production source change is required. `hmr.ts` adopted `serve()` from #12558 with async `shutdown()` (awaiting `stop(true)` then `hmrRunner.close()`), preserving `configuredPort`, custom event/app ports, `HOST: '127.0.0.1'`, a 503-before-fetch guard, and the bounded `createHmrFetch` readiness wrapper while passing `hmrProxyServer.port` to the child. The #12559 graceful-shutdown fix lets `hmrRunner.close()` finish on SIGINT/SIGTERM; new `hmr-shutdown.test.ts` guards ephemeral-port serving, SIGTERM exit 0, and port release (while `hmr-startup.test.ts` covers occupied-port startup). The component README changes are docs-only: the queueTask audit found no render-queued async prop-keyed work in `app/`, and the non-blocking-Frame audit found no essential no-JS content hidden in `<template>` (fallbacks carry noscript copy or are hidden/JS-only). The #12561 406 response body is guarded both directly (`app/middleware/compression-vary.test.ts`) and through the installed `compression()` middleware (`app/middleware/compression.test.ts`); #12562 is unreachable because `app/middleware/skip-csrf.ts` passes a function origin resolver (its `/i` Cloudflare regex is non-stateful); #12563 preserves the existing `staticFiles('./public')` escape checks, and the follow-up fixed the mirrored pre-fix `startsWith('..')` false negative in the app's `app/storage.ts` `isInside()` public-directory guard (`app/storage.test.ts`), with the same containment rule in `scripts/skills-sync-lib.ts` (`scripts/skills-sync-lib.test.ts`). The #12557 link-only rule reaches the app through `defaultPrefetch`: `prefetchFrame`'s `processFrame` now receives only link elements in `context.assets`; the app's standalone 4xx fragment fallback (`prefetchFrameAssets`) was updated to parse only `link[href]`/`<template>` and skip `<script src>`, while `prefetchFrameAssetElements` retains explicit script selection for a custom hook. `app/assets/frame-asset-prefetch.test.browser.ts` guards both paths. #12564 changes only the test assertion library, and #12565 is unreachable because the app is `"type": "module"` with no CommonJS TypeScript modules. For #12543 the app now mounts fetch-mode browser HMR same-origin on the dev proxy at `/__remix_hmr` (default `browserHmrChannel: 'fetch'`), so there is no separate `hmrEventServer`/`HMR_EVENT_PORT` or CSP port exception; `hmr.ts` calls `createHmrFetch(createHmrReadyFetch, runner, proxyFetch, ...)`, serves `hmrRunner.fetch(request)` before the readiness gate, and stops only the proxy then the runner. The follow-up also wired the #12502 `bun-hmr` package: `npm run hmr:bun` runs `hmr.bun.ts` (`transforms: ['remix/component-hmr/bun-hmr']`, same-origin fetch mode), `app/assets.ts` selects `remix/bun-hmr/runtime` when `REMIX_BUN_HMR=1`, `server.bun.ts` emits server ready, exits on disconnect, logs the proxy port, and rebuilds the request URL from trusted forwarded headers via `rewriteTrustedProxyOrigin()` (`app/utils/hmr-proxy-origin.ts`, because `Bun.serve()` has no `trustProxy`). `hmr-shutdown.test.ts`/`hmr-startup.test.ts` guard both Node and Bun scripts, and `app/utils/hmr-proxy-origin.test.ts` covers origin rewriting. The #12569/#12570/#12571/#12572 HMR fixes are dev-only internals reached via `remix/component-hmr/node`, `remix/component-hmr/bun-hmr`, `remix/node-hmr`, and `remix/bun-hmr`; #12519/#12566/#12568/#12573 need no app action. The previous `39339fae` bump needed no production source change: #12596 is internal `@remix-run/component` client-rendering scripting work in `vdom.ts`/`vnode.ts` with unchanged public APIs and a patch changeset. The `b6da231c` bump needed no production source change either: #12597 is docs/guides-only, and the newly authored chapter 12 was re-audited against the app's cookie/session/auth/CSRF/CSP seams (`app/middleware/{session,auth,skip-csrf,root}.ts`, `app/actions/auth/**`) with no drift found. This `de73497a` bump needs no production source change: #12609 is guides/docs-only (chapter 16 authored, chapter 01 quickstart consolidated) and #12608 is test-only and excluded from published tarballs. Chapter 16 was re-audited against the app: `remix.json` is loaded through `loadConfig()` and spread into `createAssetServer()` (`app/assets.ts`); `app/routes.ts` and `app/actions/**` controller ownership match `remix routes`/`doctor`; `scripts/db.ts` calls `runRemix()`; and `tsconfig.json` matches the guide's `node-tsx` block while the app intentionally carries a separate `tsconfig.bun.json`. This `4d083615` bump needs no production source change: #12612 and #12613 are guides/READMEs-only (chapter 14 authored; guides 01/03 drop Deno; `INDEX.md` ranges updated). Chapter 14 was re-audited against the error/cancellation seams (`server.ts`, `server.bun.ts`, `app/utils/server-handler.ts`, `app/middleware/{root,api-errors,request-timeout,query-abort}.ts`, `app/assets/{entry,frame-response.browser}.tsx`, and `handle.signal` consumers); the remaining deviations (pre-shell render failures logged by both render and server hooks, in-slot frame recovery card, unused `app.ready()`) are recorded in `docs/guide-skill-coverage.md`. This `9ab112e2` bump itself needed no production source change, and the same-day follow-up adopted its two router features: `app/router.ts` now wires named `defaultHandler: notFound` (`app/ui/not-found-page.tsx`) and `errorHandler: serverError` (`app/ui/server-error-page.tsx`), each typed with only the context values it uses instead of `AppContext` (avoiding the circular reference the stored-handler `NoInfer` fix enables). `serverError` renders the app-styled 500 document or frame fragment for route action, action middleware, `defaultHandler`, and custom matcher throws, logs once via `console.error`, and rethrows `/api/*` failures so `apiJsonErrors()` keeps its JSON body, request id, and structured log. Router middleware throws, pre-shell render failures, aborts, and `errorHandler` throws still reach `handleServerError()` / Bun's catch; the browser frame resolver keeps its in-slot 5xx recovery card. Guard: `app/ui/server-error-page.test.tsx`. Deliberate deviations remain: `SameSite=Strict` on the session cookie, no OAuth/OIDC provider, no `cop()`/`cors()`, and the Bearer-token API authenticates via `apiTokenAuth()` outside `auth({ schemes })`.

Per-bump records (build/source pairs, PR ranges, runtime deltas, app-clearance notes, verification) live in [`docs/remix-pin-history.md`](../../../../../../docs/remix-pin-history.md). The chapter-to-skill registry is [`docs/guide-skill-coverage.md`](../../../../../../docs/guide-skill-coverage.md). Operational pnpm recipes are in [`docs/pnpm-remix-preview-installs.md`](../../../../../../docs/pnpm-remix-preview-installs.md) (current release-asset flow); old `github:…#path:` recipes are in [`docs/history/pnpm-git-hosted-installs.md`](../../../../../../docs/history/pnpm-git-hosted-installs.md).

## Preview release assets (2026-11-04+)

Since #12174 the app pins the two tarball assets from the latest
`remix-run/previews` main release, not `t/preview.json` or
`github:…#branch&path:`. Each `main` commit gets a release tagged
`v0.0.<date>-main-<source-sha-8>` since #12319 (older builds use
`v0.<date>.<counter>-main-<sha>`; main builds used counter `0`); every package
tarball rewrites its `@remix-run/*` dependencies to the same release's asset
URLs, so the lock stays content-addressed and one build cannot drift from
another. Both tag shapes are parsed by `scripts/preview-release-tag.ts`.

- Resolve the latest main release with
  `GET https://api.github.com/repos/remix-run/previews/releases/latest` (PR
  previews are prereleases and are skipped); validate the tag's 8-hex suffix and
  both asset URLs.
- Since #12311 main preview releases are retained for 30 days (the latest
  publication is kept indefinitely), so an old lock's release URL can 404 after
  retention. Refresh before then; `remix:pin:check` warns at 25 days.
- The older retained-tarball flow (`preview/main` + `t/preview.json`) is frozen
  at `t/1bb19a01`; the `github:…#preview/main&path:` flow is older still and no
  longer installable because `packages/*/dist` is not committed. Both are
  historical; `scripts/update-remix.ts` migrates them in place. Its historical
  race: pnpm resolved the top-level `path:` entries and the transitive
  `@remix-run/*` paths independently, so a mixed lock could run a newer
  `component` than the top-level pin. The pin history has dated examples.

`npm run update:remix` automates the release flow: read `releases/latest`,
rewrite both specs, install, verify one release tag, frozen check, skill links,
current-pin string refresh (historical `Since …` lines skipped; the analysis
`Current pin` line is refreshed too; `--no-docs` opts out), guide-delta refresh
(hash the installed `node_modules/remix/guides/NN-*.md` before and after the
install and rewrite the guide-coverage anchor's `Guide delta for this bump:`
sentence), analysis-doc gate, typecheck/lint/format/tests, then the pin-history
entry + newest-first table row (editorial bullets remain TODO). `npm run
remix:pin:check` verifies lock/tag unification and the analysis `Current
install`/`Current pin` lines, HEADs the assets, and warns when the pin is not
the newest main release or is older than five days. Install retries use the
universal `--config.fetch-retries=…` / `--config.fetch-retry-*-timeout=…` form
because pnpm 12 removed the dedicated `--fetch-retries`/`--fetch-retry-*` flags.

### Bumping across a breaking change (`update:remix` is not atomic)

The script installs and refreshes docs **before** it runs the checks, so a
consumer-breaking bump stops it at `== Checks ==` with the pin already applied.
It prints the modified files, the failing step with its last 20 output lines, a
resume command, and the pin-history scaffold; `--verify` re-runs the analysis
gate plus typecheck/lint/format/tests without network or install, then writes
the missing pin-history entry from the persisted abort context.

- Expect the stop at `typecheck`. `package.json`, `pnpm-lock.yaml`, the skill
  symlinks, the current-pin strings, and the analysis `Current pin` line are
  already at the new tag; lint, format, tests, and the pin-history write are what
  did not run. `--no-tests` does not skip `typecheck`.
- Expect a docs-gate stop even when the install and code are clean. The refresh
  rewrites the pin sentence plus the analysis `Current pin`/`Current range
  summary` lines, but AGENTS's editorial `Current bump (old → new): N commits`
  paragraph and the analysis bullets still describe the old range. Until they
  are rewritten, `scripts/remix-pin-docs.test.ts` → "keeps the real AGENTS
  current bump on the current install" fails inside the first
  `npm run test:parallel`, after the install and before the pin-history write.
  Add the new Current-bump paragraph, demote the previous ones, rewrite the
  analysis bullets, then run `npm run update:remix -- --verify`; no reinstall is
  needed.
- Do not re-run `update:remix` to finish. When the tag already matches and the lock
  is unified it prints `Already up to date; nothing to do.` and returns **before**
  the checks, so it cannot rerun them.
- Fix the source, then run `npm run update:remix -- --verify` (or the individual
  checks). A successful update writes the history entry/table row; a resumed
  `--verify` writes the same entry from the persisted abort context once its
  checks pass. A preflight failure happens before install, prints the step/tail
  without a scaffold, and leaves the tree untouched, so the plain command can be
  re-run after fixing.
- **Re-targeting after a newer preview publishes:** restore the tracked tree
  (`git restore .`), delete `tmp/remix-pin-update.json`, and re-run from the
  committed pin. `git restore` does **not** roll back `node_modules`: if the
  aborted run already installed a newer build, `snapshotGuideHashes()` takes
  its "before" snapshot from that stale tree and can report "all 17 chapters
  byte-identical" even when the upstream package diff changed a guide. Reset
  `node_modules` to the committed lock (`pnpm install --frozen-lockfile`) before
  re-running, or cross-check the guide delta against the upstream
  compare/tarball diff and correct `docs/guide-skill-coverage.md` by hand.
- **`--no-tests` + `--verify` postscript:** `--no-tests` writes the pin-history
  entry with `tests skipped (--no-tests)` and clears the resume context. A later
  `--verify` leaves that existing entry unchanged (`No matching aborted-update
  context; pin-history entry not written`), so copy the final
  `Verification at …` summary from the `--verify` log into `AGENTS.md` and
  `docs/remix-pin-history.md` yourself.
- Re-audit the learned anchors by hand: the docs refresh rewrites current-pin
  strings, the mechanical `Current pin` line, and the `Current range summary`
  commit count only, so `Revalidated: <date>`, the summary prose, and every
  `file.ts:NNN` anchor stay stale. List
  candidates with
  `grep -rnE '(frame|navigation|component|diff-dom|frame-runtime|form-navigation)\.ts:[0-9]' .opencode/skills/learned`,
  resolve the installed tree with
  `readlink -f node_modules/.pnpm/node_modules/@remix-run/component`, and check
  each hit with `sed -n '<start>,<end>p'` before changing the number.
- Map a moved anchor by content instead of guessing. Read the old install's
  line, then search the new file for that text and cite the match:
  ```sh
  OLD=$(ls -dt node_modules/.pnpm/@remix-run+component@*<old-sha>* | head -1)
  NEW=$(node -e "console.log(require.resolve('@remix-run/component/package.json',{paths:[require.resolve('remix/package.json')]}))")
  sed -n '<old-line>p' "$OLD/src/runtime/frame.ts"
  grep -n '<distinctive code from that line>' "$(dirname "$NEW")/src/runtime/frame.ts"
  ```
  Resolve the new package with `require.resolve` (or the newest `.pnpm` dir);
  an older hashed `@remix-run+component@…` copy otherwise wins and reports a
  bogus “no move”. Prefix the package when the basename is ambiguous
  (`frame.ts`, `server/stream.ts`, `database.ts` exist in several packages).
  If the text is gone, the code moved or was deleted — grep the symbol
  (`renderComponent`, `handle.update`, `EXEC_URL_ATTR`, `createControlledState`)
  and rewrite the claim, do not keep the stale line. Re-pin the provenance
  string (`at source <sha>`) only for anchors actually re-checked; historical
  mentions in `AGENTS.md`/`remix-pin-history.md` stay as written.
- Review the lines the refresher reports as skipped (`Left N historical/ambiguous
  line(s) unchanged`) instead of assuming they are current.
- `refreshPinDocs()` replaces every non-whitelisted occurrence of the old tag
  and source; only lines matching `Since|Revalidated|Validated|Current range|
  older than` are protected. Audit every `git diff` hunk that mentions the
  retired tag/source before committing: it also rewrites historical prose such
  as `chapter N was authored at <sha>`, `Fixed: … at pin <sha>`, `Re-tested …
  unchanged in the <sha> range`, a dated `Chapter N re-audit (… preview <tag>)`,
  and `This <sha> bump …`. Restore those historical values, or rephrase them so
  they no longer carry the retired token; otherwise an old event appears to
  have happened at the new pin. Keep active provenance pointers (`at source
  <sha>`) at the new pin only for anchors actually re-checked.
- `npm run remix:pin:check` validates the mechanical drift in this reference and
  `AGENTS.md`: installed versions/tag/source, the lock's release-tarball ref
  count, the `Current pin` endpoint, the `Current range summary` commit count,
  and the AGENTS `Current bump` endpoint. It does not validate the summary's PR
  list/prose, the package-delta claims, or the pin-history editorial bullets, so
  those still need a real diff and review at bump time. Observed 2026-11-25
  (`d593e542` → `8a8adc7b`): the refreshed doc claimed “2 commits” while the
  install was 18 commits ahead. Cross-check the commit count and PR list when
  filling the history entry, and diff the installed trees before writing the
  package delta.

### Add an app-level guard for behavior the bump fixes

The upstream range usually ships its own regression test, but the app suite does
not run vendor tests, so a later bump can silently regress interaction the app
depends on. When the range fixes such behavior, port the **observable** case
into a minimal app-level browser guard (e.g. `#12461` frame-reload focus and
`#12462` dialog guard focus at `81d4bfb4`):

- Read the upstream test at the new ref
  (`gh api repos/remix-run/remix/contents/<path>?ref=<sha>`), keep its trigger
  and assertion, and drop vendor fixtures.
- Use the smallest app seam: `run()` + `clientEntry` + `renderToStream` for
  frame/runtime behavior (`app/ui/frame-reload-focus.test.browser.tsx`), or the
  installed primitive with real layout for UI behavior
  (`app/ui/dialog-focus-guard.test.browser.tsx`).
- Install a streamed document without replacing the runner shell: append parsed
  `<head>` children to `document.head`, `replaceChildren` the body, and remove
  `style[data-rmx-style]` / `script[data-rmx-import-map]` in `afterEach`.
- For focus guards, select `[data-rmx-focus-guard][tabindex="0"]`; inactive
  boundaries (`tabindex="-1"`) also carry the bare attribute.
- Assert the user-visible property (same node focused, selection/value kept,
  redirected target inside the surface), not vendor internals. Wait two
  `requestAnimationFrame`s before Firefox scroll assertions; Firefox replays a
  stale scroll after the guard's `focus()`.
- Prove the guard fails on the old pin when practical, run it on Chromium and
  Firefox, then update the bump record and AGENTS browser counts.

A provenance label rewritten by a global pin replacement is not a revalidation:
audit every `at source <new-sha>` against the installed symbol/line before
trusting it, and resolve opaque hashed packages through
`readlink -f node_modules/.pnpm/node_modules/@remix-run/<pkg>` (a top-level real
directory can be stale, and `ls … | head -1` can pick an old copy).

## Preview release pair

Only two top-level entries are needed — `remix` and `@remix-run/ui`. Do not
declare `@remix-run/component`(-hmr) directly; they arrive transitively and
dedupe to one copy:

```jsonc
"remix": "https://github.com/remix-run/previews/releases/download/v0.0.20261221-main-9ab112e2/remix.tgz",
"@remix-run/ui": "https://github.com/remix-run/previews/releases/download/v0.0.20261221-main-9ab112e2/ui.tgz"
```

Both must come from the same release. Do not hand-pin one and leave the other
on an older release tag.

**Released npm versions instead.** If the app leaves the preview line for
published versions, `^3.2.0` / `^0.13.1` are the release-day pair. On a `0.x`
package, `^0.13.1` means `>=0.13.1 <0.14.0` — it locks the minor and allows only
patches, which is correct because a `0.x` minor can be breaking (0.11 -> 0.12
deleted the styled `button`/`breadcrumbs`/`checkbox`/`input`/`radio` modules plus
the package-root runtime and JSX exports; 0.12 -> 0.13 removed the styled
wrapper prop types and renamed `toggle.control` to `toggle`). Do not widen the
range across a `0.x` minor boundary.

## When to Use

- A project pins Remix previews as release asset tarballs (or, historically,
  retained `t/<sha>` tarballs / `github:owner/repo#branch&path:subdir`) and
  upstream has moved
- Before running `npm run update:remix`, `pnpm update <dep>` or `npm update <dep>`
- When debugging regressions after a dependency update
