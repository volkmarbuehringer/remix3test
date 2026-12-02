# Testapp Agent Guide

This app was scaffolded with `remix new`. Use these conventions when continuing to build it out.

## Commands

```sh
npm i
npm run start
npm test
npm run test:parallel
npm run test:quick
npm run test:e2e:parallel
npm run test:e2e:chromium
npm run test:e2e:firefox
npm run test:coverage
npm run test:webkit
npm run typecheck
npm run format
npm run format:fix
npm run knip
npm run update:deps
npm run update:remix
npm run dev:mastra
```

This App uses Remix 3, no REACT

at .opencode/skills/ are skills for Remix 3 development

## Working Sessions

Load the `agent-ops` skill (§ Checkpoint Handoff) before winding down a session, when context is already high, or when an unrelated request arrives mid-task — it defines this workspace's checkpoint, artifact-isolation, and follow-up-prompt rules.

## Remix Source References

When you need API docs or usage examples for a `remix/*` subpath:

- Package READMEs: `node_modules/remix/src/<package>/README.md` (installed vendor docs)
- Vendor `remix` skill: `.agents/skills/remix/SKILL.md` (a single flat file — the installed build ships no `references/` directory). Drill into `node_modules/remix/INDEX.md` and the matching package README for API detail.
- Installed package source (for version-pinned line refs): `node_modules/.pnpm/@remix-run+<pkg>@*/node_modules/@remix-run/<pkg>/src/...`
- **Installed versions and pin:** `remix` 3.3.0, `@remix-run/ui` 0.14.0, `@remix-run/component` 1.3.0, `@remix-run/component-hmr` 1.0.2. Since the 2026-11-04 migration the pin is the `remix-run/previews` release `v0.0.20261202-main-89de1e2b` (source `89de1e2b`), installed from its `remix.tgz`/`ui.tgz` assets — not a `github:…#preview/main&path:` or `t/<sha>/` build. #12174 replaced the `preview/main` retained-tarball branch with one GitHub release per `main` commit, so the two asset URLs in `package.json` and the 277-ref unified lock are the pin. Since #12311 main preview releases are retained for 30 days (the latest publication is kept indefinitely); since #12319 main release tags use `v0.0.<date>-main-<sha>` (older pins keep `v0.<date>.<counter>-main-<sha>`).
- **Current bump (`824f2701` → `89de1e2b`):** 3 commits. `@remix-run/fetch-proxy` #12484 also strips connection-specific headers from upstream responses (including fields named by `Connection`, while ignoring malformed field names), and `@remix-run/node-fetch-server` omits connection-specific headers from HTTP/2 response writes and logs/destroys a fallback error response that cannot be written. #12418 adds `Modern Browser UI` guidance to the bundled Remix agent skills (CLI template skill + patch changeset; no runtime source). #12483 fixes the Record Store demo so development frame responses send `Cache-Control: no-store`, making repeated server-edit HMR reloads visible. Versions (`remix` 3.3.0, `ui` 0.14.0, `component` 1.3.0, `component-hmr` 1.0.2) and all 15 guides are unchanged. App impact: no production source change required — `hmr.ts`'s `createFetchProxy()` and `server.ts`'s `createRequestListener()` consume the patched surfaces, and the full suite passes. Verification: `npm run update:remix -- --verify` passes (analysis-doc gate, typecheck, lint, format, full suite); `npm run remix:pin:check` passes. Full suite green: server 217 files / 380 suites / 2,467 tests (2,466 pass, 1 todo, 0 fail, ~224 s); browser 79 files / 129 suites / 1,250 tests (1,248 pass, 2 skipped, 0 fail, ~90 s); e2e 62 files / 66 suites / 322 tests (322 pass, 0 fail, ~535 s; Chromium and Firefox). See `docs/remix-pin-history.md`.
- **Previous bump (`9345dc17` → `824f2701`):** 3 commits. `@remix-run/ui` #12481 (minor changeset, unreleased) adds a lazy `animateExit((node) => config)` callback form evaluated when removal begins, so the exit keyframe can use current parent state or DOM measurements; returning `false`/`null`/`undefined` skips the exit, and the existing config/`true`/`false` forms are unchanged. #12478 slims the `remix new` starter template (`template/AGENTS.md`, landing page/prompt button, two SVGs) and indexes guide sections in `packages/remix/INDEX.md`, carrying only unreleased `remix`/`cli` changesets and no runtime source. #12480 fixes a flaky spring-iterator example test in the docs site. Versions (`remix` 3.3.0, `ui` 0.14.0, `component` 1.3.0, `component-hmr` 1.0.2) and all 15 guides are unchanged. App impact: no production source change was required — at bump time the app had zero `animateExit` call sites, and template/docs/test changes do not reach it; a follow-up now uses `animateExit()` for lists-editor row deletion (160 ms collapse via `exit()`) and `animateEntrance()` for client-added rows (initial/frame-loaded rows stay unanimated). Verification: `npm run update:remix -- --verify` passes (analysis-doc gate, typecheck, lint, format, full suite); `npm run remix:pin:check` passes. Full suite green: server 217 files / 380 suites / 2,467 tests (2,466 pass, 1 todo, 0 fail, ~223 s); browser 79 files / 127 suites / 1,238 tests (1,236 pass, 2 skipped, 0 fail, ~77 s); e2e 62 files / 66 suites / 322 tests (322 pass, 0 fail, ~543 s; Chromium and Firefox). See `docs/remix-pin-history.md`.
- **Previous bump (`0bf53f10` → `9345dc17`):** 2 commits. `@remix-run/ui` commits select/combobox/listbox selections immediately instead of after a close/flash sequence (#12262; minor changeset, marked BREAKING): `select` and `combobox` show the chosen label while the popup starts closing and dispatch their change events after the label and hidden form value update, while `combobox` also selects its input text immediately; `select.Context` drops `labelSwapDelayMs`, `listbox.Context` drops `flashSelection`/`selectionFlashAttribute`/`onSelectSettled`, `ListboxRef.select()`/`selectActive()` return `void`, `onSelect` runs synchronously, and the `data-select-flash`/`data-combobox-flash`/`data-listbox-flash` attributes plus `lib/flash-attribute.ts` are removed. `@remix-run/cli` #12472 (patch) starts the HMR proxy server and awaits `listening` before spawning the app server, and treats the runner as optional during shutdown, so an occupied proxy port reports one clear error and exits instead of also failing the child with `EPIPE`; the template and record-store demo `hmr.ts` files gain the same ordering. Versions (`remix` 3.3.0, `ui` 0.14.0, `component` 1.3.0, `component-hmr` 1.0.2) and all 15 guides are unchanged; no public export changed. App impact: no `ui` source change — the app never imports `select`/`combobox`/`listbox` (only `menu`/`animation`); `hmr.ts` is an app-owned copy, so the bump does not rewrite it — the listen-first startup and optional-runner shutdown were ported manually after the bump. Verification: `npm run update:remix -- --verify` passes (analysis-doc gate, typecheck, lint, format, full suite); `npm run remix:pin:check` passes. Full suite green: server 212 files / 374 suites / 2,430 tests (2,429 pass, 1 todo, 0 fail, ~223 s); browser 79 files / 127 suites / 1,238 tests (1,236 pass, 2 skipped, 0 fail, ~79 s); e2e 62 files / 66 suites / 322 tests (322 pass, 0 fail, ~528 s; Chromium and Firefox). See `docs/remix-pin-history.md`.
- **Previous bump (`dc816d9e` → `0bf53f10`):** 4 commits. `@remix-run/ui` fixes overlay behavior: #12470 keeps focus on the outside control when a popover closes unless focus is still inside the closing surface (or a nested surface) or has fallen back to the document body, so the exit animation no longer steals it back to the opener; #12260 reapplies modal background shielding (`inert`/`aria-hidden`) after a named-frame reload strips it, keeps the scroll lock in a per-document adopted `CSSStyleSheet` so replacing `<html>` attributes cannot unlock the page, and restores the modal's last focused control after client navigation resets focus to the body (while respecting disabled initial focus and interactive Toast regions); #12261 adds 31 shared overlay conformance cases for dialog/popover/menu/select/combobox (`axe-core` devDependency; fixtures not published). `@remix-run/node-hmr` #12471 writes an SSE `: heartbeat` comment every 30 s on the browser HMR stream so an idle client/proxy (e.g. `createFetchProxy()`) is not dropped after ~5 min; the interval is `unref()`'d and cleared on close. Versions (`remix` 3.3.0, `ui` 0.14.0, `component` 1.3.0, `component-hmr` 1.0.2) and all 15 guides are unchanged; no public export or breaking change. App impact: no production source change — menus opt out of vendor focus restoration (`restoreFocusOnHide: false`), `ConfirmDelete` (the app's one `dialog`) gets #12260 vendor-side with a new guard in `app/ui/confirm-delete.test.browser.tsx`, and `hmr.ts`'s `createFetchProxy()` path gets the heartbeat. Verification: `npm run update:remix -- --verify` passes (analysis-doc gate, typecheck, lint, format, full suite); `npm run remix:pin:check` passes. Full suite green: server 210 files / 369 suites / 2,410 tests (2,409 pass, 1 todo, 0 fail, ~222 s); browser 79 files / 127 suites / 1,236 tests (1,234 pass, 2 skipped, 0 fail, ~77 s); e2e 62 files / 66 suites / 322 tests (322 pass, 0 fail, ~551 s; Chromium and Firefox). See `docs/remix-pin-history.md`.
- **Previous bump (`382477df` → `dc816d9e`):** 1 commit. #12469 improves `@remix-run/assets` compilation, serving, memory retention, and watcher behavior without public API changes: script/style compilation resolves and emits the optimized module graph once instead of repeating traversal for hrefs, preloads, and import maps; warm `getScriptEntry()` calls use targeted shallow clones instead of `structuredClone`; watch mode preserves the `oxc-resolver` cache and avoids a duplicate `chokidar` watcher when an active browser HMR channel is present; `module-store` removes reverse-index edges without scanning the whole index map; hot-path filesystem, package, `accessPolicy`, and `sideEffects` lookups are cached; emitted assets are pre-encoded and served with `Content-Length` on 200/HEAD and `Cache-Control` on 304; and non-watch mode releases intermediate transforms/source maps and bounds emitted caches by LRU bytes. Versions (`remix` 3.3.0, `ui` 0.14.0, `component` 1.3.0, `component-hmr` 1.0.2) and all 15 guides are unchanged; no breaking change. App impact: no production source change — `app/assets.ts` uses the standard `createAssetServer({ watch, hmr, sourceMaps, fingerprint, scripts })` surface and the app only calls `getScriptEntry()`/`fetch()`/`getHref()`/`close()`; it does not import changed internals or assume the old response-header shape, and `app/assets.test.ts` covers the conditional-request path. Verification: `npm run update:remix -- --verify` passes (analysis-doc gate, typecheck, lint, format, full suite). Full suite green: server 201 files / 358 suites / 2,362 tests (2,361 pass, 1 todo, 0 fail, ~210 s); browser 79 files / 127 suites / 1,234 tests (1,232 pass, 2 skipped, 0 fail, ~80 s); e2e 62 files / 66 suites / 322 tests (322 pass, 0 fail, ~550 s; Chromium and Firefox). See `docs/remix-pin-history.md`.
- **Older bumps (`0b3f4e8b` and earlier):** every per-bump PR range, runtime delta, breaking/app-clearance note, anchor re-pin, and verification line is in `docs/remix-pin-history.md` (dated entries plus the newest-first table); the upgrade method is in `.opencode/skills/learned/remix3/references/remix3-build-and-tooling/upstream-dependency-analysis.md`.
- **Guides and history:** chapters 01/05/09 last changed at `a5cc1ea2` (#12306 `rmx:navigation`); chapter 04 gained the per-style `@layer rmx.*` sub-layer paragraph and the styling-card hover fix at `9e4da4d3` (#12352) — the 2026-11-19 §04 re-audit then found the stacked-card layouts (`table.mobileCards`, `listsCardsStyle`) had silently lost every contested parent→cell declaration; both now boost them with `!important` + `min-width: 0`, guarded by `test/responsive.ts` `assertMobileCards()` and the `/admin/lists` phone test (see `docs/guide-skill-coverage.md`); chapter 12 gained its one-sentence `render()` rejection note at `3273a048`; all other chapters are still `ca504176`'s. Per-bump PR ranges, runtime deltas, app-clearance notes and verification: `docs/remix-pin-history.md` (method: `.opencode/skills/learned/remix3/references/remix3-build-and-tooling/upstream-dependency-analysis.md`).

Do not reference `~/remix` (a separate vendor checkout) — the installed `node_modules/remix` / `node_modules/.pnpm/@remix-run+<pkg>@*/` tree and the in-project vendor skills are authoritative.

## Browser Support Floor

- **Floor: Chrome/Edge 126+ and Safari/iOS 18.2+.** `app/assets.ts` targets `chrome: '126'`, `safari: '18.2'`, `es: '2022'`. Two features used without a fallback set that floor: `spring()` emits CSS `linear(...)` easing (Safari 17.2+), and cross-document View Transitions require Chrome 126 / Safari 18.2. Do not lower the target without adding a non-`linear()` spring fallback and accepting that the shell's `@view-transition` opt-in is ignored.
- **Firefox is supported with graceful degradation.** Playwright Firefox runs in the browser and e2e suites, but Firefox does not (as of 2026-11) run cross-document View Transitions: it ignores `@view-transition` and navigates normally. Same-document transitions are feature-checked before use.
- **WebKit coverage is opt-in.** `PLAYWRIGHT_WEBKIT=1` defines the `webkit` project; `npm run test:webkit` runs browser + e2e under it, and `.github/workflows/webkit.yml` runs the same on demand from the Actions tab. That workflow is manual-only since 2026-11-17 and disabled in the repo's Actions settings: nightly scheduled runs never got a single browser-test file started in the runner (0/69, then the 90 s no-progress timeout). The default Chromium+Firefox run is unchanged. Playwright WebKit is **engine coverage, not the Safari app**; the floor stays Safari/iOS 18.2+. WebKit reports `link.relList.supports('prefetch') === false`, so `frame-asset-prefetch` tests assert the no-op path there. On Fedora the fallback WebKit build needs ICU 74/libjpeg 8, which are not installed; Ubuntu 24.04 CI gets them from `playwright install --with-deps webkit`.
- **View Transitions scope.** `app/ui/document.tsx` opts full documents in under `@media (prefers-reduced-motion: no-preference)`. Persistent chrome is named `app-header` (`app/ui/main-nav.tsx`) and `app-sidebar` (`app/ui/sidebar-layout.tsx`); a `view-transition-name` must be unique per document. Frames do not participate by default — a frame swap is not a document navigation — so only login/logout and links carrying `data-rmx-document` morph, plus the **one scoped frame swap**: the admin lists grid ⇄ edit/create panel (`app/assets/frame-transition.browser.ts`) runs a same-document transition through the `defaultResolveFrame` commit hook, names only `[data-frame-transition-region="admin-lists"]`, and hides the root snapshots under `html[data-frame-transition]` (`app/ui/document.tsx`). The theme flip (`app/ui/theme-toggle.browser.tsx`) is a same-document transition with a feature check and `prefersReducedMotion()` guard.
- **Guards:** `app/ui/view-transitions.test.e2e.ts` (a real document navigation starts a transition only in Chromium/WebKit; a frame navigation never does), `app/ui/layout/nav-toggle.test.browser.tsx`, `app/ui/theme-toggle.test.browser.tsx`, `app/assets/frame-transition.test.browser.ts` (scoped frame commit decision/fallbacks), and `app/actions/admin/lists/lists-frame-transition.test.e2e.ts` (one transition per grid ⇄ editor swap, no document load).

## Building Features

Refer to `.opencode/skills/remix/SKILL.md` for the framework and `.opencode/skills/learned/remix3/SKILL.md` for this repo's learned deltas (server, data, UI, and tooling; the four former `remix3-*` skills were consolidated into it on 2026-11-26). `remix/fetch-proxy`, `remix/cookie`, `remix/middleware/render`, `remix/response/*`, and the demo apps are covered by the vendor `remix` skill and their package READMEs.

## Maintaining Learned Deltas

Only the learned skills in `.opencode/skills/learned/` are maintained by this repo — everything vendor-supplied (guides, package READMEs, the vendor `remix` skill, `@mastra/core` docs) is authoritative and read-only; learned skills should point at it, never restate it.

Learned deltas encode hard-won, often **version-pinned** facts (file/line references into the installed `@remix-run/*` packages, API behaviors, release milestones). These rot silently: the vendor code moves on while the delta stays frozen. Before relying on a learned delta, validate its version-pinned claims against the current vendor tree:

- Line/path references: confirm the referenced file still exists in the installed `@remix-run/*` packages (`node_modules/.pnpm/@remix-run+<pkg>@*/node_modules/@remix-run/<pkg>/`) or at `node_modules/remix/src/<pkg>/`, and the behavior matches the current source
- API claims: check the package README or source for the named function/operator (e.g. an `inList()` operator may now exist where a raw-SQL workaround was recorded)
- Release milestones: treat "as of beta.N" / "since vX" statements as stale unless re-confirmed against the current version

When a delta is found outdated, update the skill in place (keep the delta, correct the vendor fact). When the delta exists only to work around an upstream bug that the current pin fixes, delete the workaround guidance — and any matching app code — instead of keeping it as history; at most keep a one-line "do not reintroduce" guard. Do not delete a delta merely because the vendor now covers the same topic if the app seam is still load-bearing. Highest-drift-risk sections: `remix3` § Data > Data-Table Grids & Writes and Database & Migrations, § Server > Request-Handling Security and Controllers & Middleware (incl. `references/remix-controllers/route-contract-and-controllers.md`), and § UI > Frames.

Re-audit workflow: `docs/guide-chapter-audit.md`. Per-bump pin history: `docs/remix-pin-history.md`.

### Guide ↔ skill coverage

`docs/guide-skill-coverage.md` maps every installed guide chapter to the learned skill that owns it and lists known gaps. Update it whenever a guide is added/authored/renamed, a new learned delta lands, or a learned skill is added — and re-audit the chapters it marks `unfinished` when the vendor authors them. Vendor guides remain canonical; the registry only records who points at them.

## Starter Layout

- `app/actions/controller.tsx` is the `remix doctor` entry point for the root route map; the top-level actions (`assets`, `home`) are implemented in `app/actions/home/controller.tsx` and re-exported
- `app/routes.ts` defines the route contract
- `app/router.ts` wires routes to route handlers
- `app/middleware/root.ts` installs the conventional request-scoped renderer (`render({ assets })` from `remix/middleware/render`) used by actions
- `app/ui/` holds the view layer: the document shell, page modules (including single-consumer pages), layouts, theme tokens, and shared components
- `app/assets.ts` owns the server-side asset pipeline used by the asset route and renderer
- `public/` contains static files served from the app root
- Observability: every response carries `X-Request-Id` (`app/middleware/request-id.ts`) and every request emits one JSON `http.request` line from `requestLogger()` in `app/middleware/root.ts`; `/metrics` serves the in-process Prometheus registry (open in dev/test, `METRICS_TOKEN` required in production).

## Route Ownership

- Start from `app/routes.ts` and map each route to the narrowest owner on disk.
- Give every route map a `controller.tsx` entry point at the path `remix doctor` derives from its key path: kebab-case each key segment and join with `/` under `app/actions/`. Examples: `auth.login` → `app/actions/auth/login/controller.tsx`, `apiLists` → `app/actions/api-lists/controller.tsx`, and the root map → `app/actions/controller.tsx`. A map with direct route leaves (`get`/`post`/`form`/`resources`) also needs that `controller.tsx` file.
- Keep the real implementation in the narrowest feature controller and make the entry point a thin re-export when they differ; do not move code just to satisfy the path (e.g. `app/actions/admin/support-agent/controller.tsx` re-exports the colocated top-level `app/actions/support-agent/controller.tsx`).
- **Page modules live in `app/ui/`**, even when exactly one route imports them (`admin-users-page.tsx`, `admin-offerings-page.tsx`). The route directory holds the controller and its request handling; it does not hold the page component. `app/actions/client/` is the Client Lab showcase and keeps its own `*-page.tsx` modules. `app/page-placement.test.ts` enforces this.
- **Shared UI goes in `app/ui/`, never `app/actions/`.** A view helper two routes need moves to `app/ui/`; browser-only source stays under `<route>/public/`.
- **An action is a feature, not a shared module.** A controller may import another action's module only through a documented seam (`app/actions/mastra/`, `agent-events/intents.ts`, `chat/run-store.ts`, `lists/list-input.ts`) or as a thin re-export of the route map. `app/layering.test.ts` holds the seam table and the reason for each entry; adding a row means recording why a reviewer can re-check it.

## Route Contract Invariants

- **Every mutation route needs a same-path GET twin.** A frame-targeted form's action path becomes the frame's `src` after submission, so a later reload (or the SSE invalidate reload) GETs it. Add a `*Resolve` route (or a natural `show`) plus a handler that re-renders the page, or the reload 404s. `app/route-contract.test.ts` enforces this against an exemption table; an exemption must name the transport that keeps the path out of the frame (`native-form`, `client-fetch`, `machine-endpoint`, `no-submit-site`).
- **Dependency direction is enforced by `app/layering.test.ts`.** `app/data` is a leaf (never imports `ui`/`actions`/`middleware`/`router`); `app/ui` and `app/assets` may import action code only through `public/`; a middleware never imports `app/actions` or `app/router.ts` (AppContext derives from `createNewappMiddleware`).
- **The admin area is guarded at the URL boundary.** `adminAreaBoundary()` (wired after `render()` in `app/middleware/root.ts`) applies `requireAuth()` + `requireAdmin()` to every `/admin` and `/verwaltung` path, so a new admin page cannot ship unguarded by forgetting a controller middleware. `/admin/uploads` is the only customer-accessible prefix (`CUSTOMER_ACCESS_PREFIXES`); SSE endpoints that answer their own 401/403 are listed in `SELF_AUTHENTICATING_PREFIXES`. `app/middleware/admin-area.test.ts` pins the prefix coverage and both exception lists — add a new exception there with a reason, and keep the per-controller `requireAdmin()` as defense in depth.
- When either test fails, fix the code. Do not widen the rule, and add an exemption only with a reason a reviewer can re-check.

## `remix doctor` Action Conventions

- The `actions` suite only checks that the entry-point paths above exist; it does not inspect their contents.
- Findings are warnings and exit 0, unless `--strict` or `--fix` is passed. `remix doctor --fix` only creates/updates `app/routes.ts`, so keep the entry points in sync by hand when adding or renaming route maps.
- See `node_modules/remix/guides/14-cli-and-tooling.md`.

## Build-Out Notes

- This starter intentionally begins small; add directories like `app/data/` and `test/` only when you need them.
- Prefer putting code in the narrowest owner before introducing shared modules.
- Avoid generic dumping-ground directories like `app/lib/` or `app/components/`.

## Frame Rendering Invariants (conventional `render()` middleware)

- Every blocking `<Frame>` (no `fallback` prop) must render HTML on **all** responses, including error paths — a non-HTML response fails the whole outer page render. Prefer giving frames a `fallback` so failures degrade to the slot instead.
- Frame render errors surface through `onError` unless the request is one of upstream's own internal frame subrequests. Since remix #11941 that distinction is by **object identity** (an `internalFrameRequests` `WeakSet`), not the `X-Remix-Frame` header: browser-initiated frame requests carry the header but are reported like any other request, while internal `followFrameRedirects` subrequests stay a no-op so the error is reported once by the enclosing render. The `fallback` slot remains the in-slot visibility mechanism.
- Frame sub-requests copy all outer request headers minus hop-by-hop/`sec-fetch-*` (allowlist → denylist since #11607). App control headers like `X-Agent-Prefill` therefore reach nested SSR frame resolutions — see the note in `app/utils/agent-prefill.ts`. Cross-origin frame resolutions additionally strip cookies/credentials.
- Client-entry props are JSON-serialized. Since remix #12125 (build `57ecca4cba`) elements in `children`/`fallback` may carry `css()` mixins (including mix arrays) and hydrate; `on()`/`ref()`/custom `createMixin()` mixins still cannot cross. The former `app/ui/lazy-frame.test.browser.tsx` guard was deleted with the built-in `loading="lazy"` migration, so **no app-level test covers the serialized-prop path now**; follow constraint 5 in `.opencode/skills/learned/remix3/references/remix3-frame-cliententry/cliententry-lifecycle.md`, and re-add a `renderToString()` + `run()` hydration test if a client entry again passes element props with `css()` mixins.
