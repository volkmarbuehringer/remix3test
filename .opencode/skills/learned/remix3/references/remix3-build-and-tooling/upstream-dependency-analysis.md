# Upstream Dependency Change Impact Analysis

**Source:** `remix-upstream-dependency-analysis`

**Extracted:** 2026-07-10
**Re-validated:** 2026-12-09 against preview release `v0.0.20261209-main-9681e820` / source `9681e820`; the retained-tarball and `github:…#preview/main&path:` flows below are historical.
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

    Overrides can be **partial**. `run({ prefetch })` replaces only the fetch function; `startPrefetching(signal, override)` still installs the intent/viewport listeners and calls that override. That is why #12256/#12286's viewport scroll-settle and hidden-tab pause reached this app even though it shadows the default prefetcher. Map the listener/observer half separately from the overridden function. Observer behavior must be verified against the real `run()` — `render()` never boots the prefetch listeners, so it needs an e2e case (`app/actions/admin/admin-lists-prefetch.test.e2e.ts`, `app/actions/client/clients-prefetch.test.e2e.ts`).

4c. **Prefer a new vendor built-in over an app-owned workaround — but audit the gaps.** When a bump adds a first-party implementation of something the app built itself, grep production call sites before keeping the workaround. Custom options exercised only by the workaround's own tests are not requirements. Compare the remaining gaps — observer margins, event semantics, fallback requirements, named-frame behavior — migrate only the production usage, then delete the workaround and its unit/browser tests, keeping one app-level integration e2e for the wiring. This removes the old client entry/import map/serialized-props cost instead of layering two implementations.

    Example: #12229's `<Frame loading="lazy">` replaced the removed `app/ui/lazy-frame.browser.tsx`. The custom `rootMargin`/`pauseAnimationsWhenInactive` options had no production call sites, so the 204-line entry and its 331-line browser suite were deleted; `lazy-frames.test.e2e.ts` still guards the deferral contract. Preserve app-specific traps the built-in does not encode — here `name` remains load-bearing for the sub-frame 401 path.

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

- If `update:remix -- --verify` aborts at `analysis doc check` with `"Current range summary" says N commits; "Current pin" says M`, edit only the hand-authored `Current range summary: N commits. …` prose to match the mechanically refreshed `Current pin` endpoint, then rerun `npm run update:remix -- --verify` — no reinstall is needed.
- Re-grep version-pinned line anchors in learned deltas for every touched package. Line numbers drift even when behavior and exports do not:
  ```bash
  grep -RIn --exclude-dir=node_modules \
    -E '@remix-run/assets[^` ]*:[0-9]+|asset-server\.(ts|js):[0-9]+' \
    .opencode/skills/learned
  ```
  Re-locate the exact error string or symbol in the installed `src/` and `dist/` trees. #12469 moved the HMR fingerprint guard from `dist/lib/asset-server.js:820` to `:811` and `src/lib/asset-server.ts:1334` to `:1342`.
- Add a focused regression test for any new observable contract. #12469 added `Content-Length` on asset `200`/`HEAD` responses and `Cache-Control` on `304`; `app/assets.test.ts` now checks emitted byte length, HEAD parity, and the 304 cache-policy echo.
- **Test the reachable seam when the upstream path is not reachable.** A vendor fix can be real while the app cannot reproduce its exact trigger: `fetch` strips `#fragment`, the fixed signal is internal, or the event only fires in a private runtime branch. Do not force an e2e that navigates away or asserts a vacuous outcome. Identify the app-owned boundary that carries the state (a response header, frame handle, resolver override, or abort signal) and pin that boundary; if the runtime contract itself is the subject, add a browser test with the synthetic `Response`/URL shape the runtime accepts (see the vendor model tests) and record why the e2e is unreachable. In the `d0a8767a` bump, the hash-redirect e2e was unreachable because `defaultResolveFrame`'s `fetch` drops fragments; `app/middleware/frame-redirect.test.ts` pins `X-Remix-Redirect-To` carrying the hash, while the runtime redirect path stays covered by the vendor model test.
- Diff every file the app forked from the CLI template when `@remix-run/cli` moves. The app owns `hmr.ts`, whose startup/shutdown is a manual port of `template/hmr.ts` with app-only divergences (`HMR_EVENT_PORT`, `HOST`, the `component-hmr-server.ts` loader, and the `createHmrFetch` timeout), so template fixes never install with the pin. Compare `node_modules/.pnpm/@remix-run+cli@*/node_modules/@remix-run/cli/template/hmr.ts` against `hmr.ts`; #12472 is the current example (listen before `run()`, optional runner on shutdown), and `hmr-startup.test.ts` guards the ordering.
- Keep `docs/remix-pin-history.md` insertable: all dated entries must stay above `**Pin history (newest first).**`, with the newest table row below the table header. Without that marker, `insertPinHistoryEntry()` appends the next entry after the table instead of into the history section.

Key focus areas when reviewing diffs:
- **New opaque types** — classes hiding previously public internals (e.g. `RoutePattern` making `.pathname` opaque)
- **Changed default behavior** — cookie codecs, encoding, serialization
- **New runtime validation** — a helper that now throws on invalid input can turn an existing unchecked `as` cast at a boundary into a 500; audit the cast adapters that feed it before updating (see `typescript-gotchas` → `dev-gotchas/references/typescript-gotchas/testable-imports-and-adapters.md`)
- **New features** — generally safe but may need opt-in adoption
- **Renamed exports** — look for `renamed|moved|deleted` in changelogs

## Current pin and history

Current install: `remix` 3.4.0 / `@remix-run/ui` 0.15.0 / `@remix-run/component` 1.4.0 / `component-hmr` 1.0.3 at preview release `v0.0.20261210-main-d0a8767a` (source `d0a8767a`). The two `package.json` specs are the release asset URLs; the lock has 277 release tarball refs at that tag.

Current pin: `9681e820` → `d0a8767a` (12 commits).

Current range summary: 12 commits.

- **#12518** adds the `ContextKey` type export from `@remix-run/fetch-router`, so libraries that export keys created with `createContextKey()` can emit portable declarations (type-only patch).
- **#12526** reduces the `@remix-run/component` client bundle after #12522 by reworking `vdom`, `vnode`, the built-in mixins, `css-mixin`, and `stylesheet`; no public API change.
- **#12532/#12537/#12540** share one unreleased `component` patch changeset and optimize `createMixin()` hosts: prototype-backed runtimes with lazy handle properties, monomorphic lifecycle events, a lightweight dispatcher, batched commit-phase callbacks, coalesced `handle.update()` calls, and direct `setAttribute`/`removeAttribute` for `data-*`/`aria-*`/`role`/`tabindex`/`id` string attributes. Reclaimed hosts refresh ancestor context when moved under a new provider, setup failures clean up slot state and abort signals, pre-aborted listener signals no longer flip lifecycle flags, and queued updates are skipped once removal starts.
- **#12529** adds the pure-TS formal-verification model checker (`scripts/utils/model-checker.ts`), initial `data-table`/`fetch-router`/`session` models, and the repo `.agents/skills/formal-verification` skill; repo-only, no installed package source.
- **#12530** hardens `<Frame>` reload: `frame.reload()` on a disposed frame returns an aborted signal without mutating `src`, dispatching reload events, or calling `resolveFrame()`; synchronous `reload()`/`dispose()` from abort/reload/commit listeners can no longer let an older reload overwrite a newer one, leave inherited state behind, dispatch `reloadComplete` after disposal, or resolve with an already-aborted signal; switching `src` during an inherited ancestor reload settles the superseded reload, and pre-aborted ancestor reloads no longer eagerly flip lazy frames out of pending.
- **#12531** cancels an abandoned downstream `Response.body` when `fetch-router` middleware throws after `next()` or returns a replacement `Response` after a request abort; a thrown `Response` stays intact for outer error boundaries on non-aborted requests.
- **#12533** fixes session deletion: `session.destroy()` after `session.regenerateId(false)` now marks the original ID in `deleteId` so server-side storage removes it, and cookie storage no longer warns when saving a destroyed session; `createFsSessionStorage()` deletes now share the per-file mutation queue and Windows file-in-use retries with saves/replacements.
- **#12534** serializes concurrent sibling nested `transaction()` calls on one scope so savepoints are created/rolled back/released in LIFO order; nested callbacks receive a scoped handle invalidated on exit, re-entrant ancestor-handle calls delegate to the active nested scope, and closed handles reject late operations. The Postgres/MySQL drivers remove transaction tokens before awaiting `COMMIT`/`ROLLBACK` so concurrent queries cannot pipeline onto a closing pooled client.
- **#12536** fixes `run()`/`navigate()` navigation interception: completed navigations keep a non-aborted signal on the `rmx:navigation` `finished` promise when `navigatesuccess` starts a follow-up navigation; server redirects to `#hash` destinations are no longer bypassed by same-document hash handling and preserve fragment scrolling/`resetScroll: 'manual'`; prevented/download navigations return before aborting `FrameCommit` animations or intercepting; legacy `data-rmx-history="replace"` replay and failed `event.intercept()` no longer leak unhandled `committed` rejections.
- **#12539** fixes `node-fetch-server` lifecycle: closed/destroyed HTTP/2 response streams are detected alongside HTTP/1; unconsumed response bodies are cancelled for `HEAD`, `writeHead()`/`write()`/`end()` failures, already-closed responses, and dropped `onError()` responses; per-request abort-error checks no longer drop healthy connections or stall `serve().stop()`; direct body reads settle with `AbortError` when Node dumps or closes an unread request; late socket errors are absorbed; and `serve()` `pendingRequests`/`stop()` now settle correctly.
- Installed-tree diff: `component` (`src/runtime/{frame,navigation,run,vdom,vnode,mixins/{mixin,on-mixin,ref-mixin}},src/style/{css-mixin,stylesheet}.ts`), `fetch-router` (`src/index.ts`, `src/lib/middleware.ts`), `session` (`src/lib/session.ts`, `src/lib/session-storage/{cookie,fs}.ts`), `data-table` (`src/lib/database.ts`), `data-table-postgres`/`data-table-mysql` (`src/lib/driver.ts`), and `node-fetch-server` (`src/lib/{node-request,request-abort,request-listener,serve}.ts`), plus their `dist`/tests/READMEs. Every other package's `src`/`dist` is byte-identical (package.json files only repoint dependency URLs); all versions are unchanged and every changeset in the range is an unreleased patch. All 15 guides are byte-identical.

App state: prefetch/resolve hooks delegate to the vendor defaults (`app/assets/frame-response.browser.tsx`, `app/assets/frame-prefetch.browser.ts`); the scoped admin-lists grid ⇄ editor swap uses the commit hook; no production code passes a `clientEntry()` as a prop/child, uses `handle.context` from serialized props, or builds `css()` at-rules through descriptors; `SuperHeaders` call sites assign typed headers and replace `setCookie` arrays rather than using the removed traps; `server.ts` starts through `serve()`; browser tests use `t.waitFor()` and property/accessor mocks.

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
gate plus typecheck/lint/format/tests without network or install.

- Expect the stop at `typecheck`. `package.json`, `pnpm-lock.yaml`, the skill
  symlinks, the current-pin strings, and the analysis `Current pin` line are
  already at the new tag; lint, format, tests, and the pin-history write are what
  did not run. `--no-tests` does not skip `typecheck`.
- Do not re-run `update:remix` to finish. When the tag already matches and the lock
  is unified it prints `Already up to date; nothing to do.` and returns **before**
  the checks, so it cannot rerun them.
- Fix the source, then run `npm run update:remix -- --verify` (or the individual
  checks). A successful update writes the history entry/table row; a preflight
  failure happens before install, prints the step/tail without a scaffold, and
  leaves the tree untouched, so the plain command can be re-run after fixing.
- Re-audit the learned anchors by hand: the docs refresh rewrites current-pin
  strings and the mechanical `Current pin` line only, so `Revalidated: <date>`,
  `Current range summary`, and every `file.ts:NNN` anchor stay stale. List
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
`#12462` dialog guard focus at `d0a8767a`):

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
"remix": "https://github.com/remix-run/previews/releases/download/v0.0.20261210-main-d0a8767a/remix.tgz",
"@remix-run/ui": "https://github.com/remix-run/previews/releases/download/v0.0.20261210-main-d0a8767a/ui.tgz"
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
