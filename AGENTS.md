# Testapp Agent Guide

This app was scaffolded with `remix new`. Use these conventions when continuing to build it out.

## Commands

```sh
npm i
npm run start
npm run hmr
npm run hmr:bun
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
- **Installed versions:** `remix` 3.5.0, `@remix-run/ui` 0.16.0, `@remix-run/component` 1.5.0, `@remix-run/component-hmr` 1.1.0.
- **Pin:** Since the 2026-11-04 migration the pin is the `remix-run/previews` release `v0.0.20261221-main-9ab112e2` (source `9ab112e2`), installed from its `remix.tgz`/`ui.tgz` assets — not a `github:…#preview/main&path:` or `t/<sha>/` build. #12174 replaced the `preview/main` retained-tarball branch with one GitHub release per `main` commit, so the two asset URLs in `package.json` and the 282-ref unified lock are the pin. Since #12311 main preview releases are retained for 30 days (the latest publication is kept indefinitely); since #12319 main release tags use `v0.0.<date>-main-<sha>` (older pins keep `v0.<date>.<counter>-main-<sha>`).
- **Current bump (`4d083615` → `9ab112e2`):** 1 commit. #12330 adds an opt-in `errorHandler(error, context)` option to `createRouter()` for errors thrown by route actions, action middleware, `defaultHandler`, and custom matchers, running inside router middleware so the response passes back through it; errors from router middleware, aborted requests, and `errorHandler` itself still reject `router.fetch()`. It also fixes stored `defaultHandler` handler typing with `NoInfer`, and refreshes the fetch-router README plus guides 02, 03, and 14 (`INDEX.md` ranges updated). No package-version changes: `remix` 3.5.0 / `@remix-run/ui` 0.16.0 / `@remix-run/component` 1.5.0 / `component-hmr` 1.1.0 stay installed, all 282 lock refs move to the new tag, and 3 of 17 installed guides changed (02, 03, 14).
  - App impact: the pin bump itself required no source change; the same-day follow-up adopted #12330. `app/router.ts` wires named `defaultHandler: notFound` (`app/ui/not-found-page.tsx`) and `errorHandler: serverError` (`app/ui/server-error-page.tsx`), typed with only the context values they use (no circular `AppContext`). `serverError` renders the app-styled 500 document/frame fragment for route action, action middleware, `defaultHandler`, and custom matcher errors, logs once via `console.error`, and rethrows `/api/*` failures to `apiJsonErrors()` so the JSON body, request id, and structured log stay unchanged. Router middleware, pre-shell render failures, aborts, and `errorHandler` throws still reach `handleServerError()` / Bun's catch; the browser frame resolver keeps its in-slot 5xx recovery card. Guard: `app/ui/server-error-page.test.tsx`.
  - Verification: `npm run update:remix -- --verify` passed the analysis gate, typecheck, lint, format, and full `test:parallel` — server 2,703 tests (2,701 pass, 1 skipped, 1 todo, 0 fail), browser 1,444 pass, e2e 392 pass (Chromium + Firefox); `npm run remix:pin:check` passed. Follow-up verification (2026-12-22): typecheck, typecheck:unused, lint, format, knip, targeted server guards 48/48, and full `test:parallel` — server 2,708 tests (2,706 pass, 1 skipped, 1 todo, 0 fail), browser 1,444 pass, e2e 392 pass. See `docs/remix-pin-history.md`.
- **Previous bumps:** every prior range, runtime delta, breaking/app-clearance note, anchor re-pin, and verification line is in `docs/remix-pin-history.md` (newest-first table at the end).
- **Guides and history:** all 17 installed chapters were restructured and renumbered at `9514c0df` (#12585): `05-interactivity.md` split into `05-interactivity.md` + `06-navigation.md`; old 06/07 became 07/08; old 08/09/10 became 10/11/12; old `11-files-and-assets.md` split into `09-assets.md` + `13-files-and-uploads.md`; old 12–15 became 14–17; and `01-start-here.md` was rewritten. Prior content revisions remain recorded in `docs/guide-skill-coverage.md` (#12578 tightened 11 of the old 15 chapters at `a088fee0`; the new chapter 12 was authored at `b6da231c` (#12597), chapter 16 at `de73497a` (#12609), and chapter 14 at `4d083615` (#12612), leaving unfinished chapter 17). Earlier revisions (`eaa28493`, `f0778342`, `9e4da4d3`, `8493fd30`, `a5cc1ea2`) remain there too. Per-bump PR ranges, runtime deltas, app-clearance notes and verification: `docs/remix-pin-history.md` (method: `.opencode/skills/learned/remix3/references/remix3-build-and-tooling/upstream-dependency-analysis.md`).

Do not reference `~/remix` (a separate vendor checkout) — the installed `node_modules/remix` / `node_modules/.pnpm/@remix-run+<pkg>@*/` tree and the in-project vendor skills are authoritative.

## Browser Support Floor

- **Floor: Chrome/Edge 126+ and Safari/iOS 18.2+.** `app/assets.ts` targets `chrome: '126'`, `safari: '18.2'`, `es: '2022'`. Two features used without a fallback set that floor: `spring()` emits CSS `linear(...)` easing (Safari 17.2+), and cross-document View Transitions require Chrome 126 / Safari 18.2. Do not lower the target without adding a non-`linear()` spring fallback and accepting that the shell's `@view-transition` opt-in is ignored.
- **Firefox is supported.** Playwright Firefox runs in the browser and e2e suites with the Navigation API, `NavigationPrecommitController`, and cross-document View Transitions, so the default Chromium and Firefox projects run the same assertions. Same-document transitions remain feature-checked before use.
- **WebKit coverage is opt-in.** `PLAYWRIGHT_WEBKIT=1` defines the `webkit` project; `npm run test:webkit` runs browser + e2e under it, and `.github/workflows/webkit.yml` runs the same on demand from the Actions tab. That workflow is manual-only since 2026-11-17 and disabled in the repo's Actions settings: nightly scheduled runs never got a single browser-test file started in the runner (0/69, then the 90 s no-progress timeout). The default Chromium+Firefox run is unchanged. Playwright WebKit is **engine coverage, not the Safari app**; the floor stays Safari/iOS 18.2+. WebKit reports `link.relList.supports('prefetch') === false`, so `frame-asset-prefetch` tests assert the no-op path there. On Fedora the fallback WebKit build needs ICU 74/libjpeg 8, which are not installed; Ubuntu 24.04 CI gets them from `playwright install --with-deps webkit`.
- **View Transitions scope.** `app/ui/document.tsx` opts full documents in under `@media (prefers-reduced-motion: no-preference)`. Persistent chrome is named `app-header` (`app/ui/main-nav.tsx`) and `app-sidebar` (`app/ui/sidebar-layout.tsx`); a `view-transition-name` must be unique per document. Frames do not participate by default — a frame swap is not a document navigation — so only login/logout and links carrying `data-rmx-document` morph, plus the **one scoped frame swap**: the admin lists grid ⇄ edit/create panel (`app/assets/frame-transition.browser.ts`) runs a same-document transition through the `defaultResolveFrame` commit hook, names only `[data-frame-transition-region="admin-lists"]`, and hides the root snapshots under `html[data-frame-transition]` (`app/ui/document.tsx`). The theme flip (`app/ui/theme-toggle.browser.tsx`) is a same-document transition with a feature check and `prefersReducedMotion()` guard.
- **Guards:** `app/ui/view-transitions.test.e2e.ts` (a real document navigation starts a transition; a frame navigation never does), `app/ui/layout/nav-toggle.test.browser.tsx`, `app/ui/theme-toggle.test.browser.tsx`, `app/assets/frame-transition.test.browser.ts` (scoped frame commit decision/fallbacks), and `app/actions/admin/lists/lists-frame-transition.test.e2e.ts` (one transition per grid ⇄ editor swap, no document load).

## Building Features

Refer to `.opencode/skills/remix/SKILL.md` for the framework and `.opencode/skills/learned/remix3/SKILL.md` for this repo's learned deltas (server, data, UI, and tooling; the four former `remix3-*` skills were consolidated into it on 2026-11-26). `remix/fetch-proxy`, `remix/cookie`, `remix/middleware/render`, `remix/response/*`, and the demo apps are covered by the vendor `remix` skill and their package READMEs.

## Maintaining Learned Deltas

Only the learned skills in `.opencode/skills/learned/` are maintained by this repo — everything vendor-supplied (guides, package READMEs, the vendor `remix` skill, `@mastra/core` docs) is authoritative and read-only; learned skills should point at it, never restate it.

Learned deltas encode hard-won, often **version-pinned** facts (file/line references into the installed `@remix-run/*` packages, API behaviors, release milestones). These rot silently: the vendor code moves on while the delta stays frozen. Before relying on a learned delta, validate its version-pinned claims against the current vendor tree:

- Line/path references: confirm the referenced file still exists in the installed `@remix-run/*` packages (`node_modules/.pnpm/@remix-run+<pkg>@*/node_modules/@remix-run/<pkg>/`) or at `node_modules/remix/src/<pkg>/`, and the behavior matches the current source
- API claims: check the package README or source for the named function/operator (e.g. an `inList()` operator may now exist where a raw-SQL workaround was recorded)
- Release milestones: treat "as of beta.N" / "since vX" statements as stale unless re-confirmed against the current version

When a delta is found outdated, update the skill in place (keep the delta, correct the vendor fact). When the delta exists only to work around an upstream bug that the current pin fixes, delete the workaround guidance — and any matching app code — instead of keeping it as history; at most keep a one-line "do not reintroduce" guard. Do not delete a delta merely because the vendor now covers the same topic if the app seam is still load-bearing. Highest-drift-risk sections: `remix3` § Data > Data-Table Grids & Writes and Database & Migrations, § Server > Request-Handling Security and Controllers & Middleware (incl. `references/remix-controllers/controllers-and-context.md`), and § UI > Frames.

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
- Observability: every response carries `X-Request-Id` (`app/middleware/request-id.ts`) and every request emits one JSON `http.request` line from `requestLogger()` in `app/middleware/root.ts`; `/metrics` serves the in-process Prometheus registry (open in dev/test, `METRICS_TOKEN` required in production), including the entrypoint-fed `http_server_pending_requests` gauge.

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
- See `node_modules/remix/guides/16-cli-and-tooling.md`.

## Build-Out Notes

- This starter intentionally begins small; add directories like `app/data/` and `test/` only when you need them.
- Prefer putting code in the narrowest owner before introducing shared modules.
- Avoid generic dumping-ground directories like `app/lib/` or `app/components/`.

## Frame Rendering Invariants (conventional `render()` middleware)

- Every blocking `<Frame>` (no `fallback` prop) must render HTML on **all** responses, including error paths — a non-HTML response fails the whole outer page render. Prefer giving frames a `fallback` so failures degrade to the slot instead.
- Frame render errors surface through `onError` unless the request is one of upstream's own internal frame subrequests. Since remix #11941 that distinction is by **object identity** (an `internalFrameRequests` `WeakSet`), not the `X-Remix-Frame` header: browser-initiated frame requests carry the header but are reported like any other request, while internal `followFrameRedirects` subrequests stay a no-op so the error is reported once by the enclosing render. The `fallback` slot remains the in-slot visibility mechanism.
- Frame sub-requests copy all outer request headers minus hop-by-hop/`sec-fetch-*` (allowlist → denylist since #11607). App control headers like `X-Agent-Prefill` therefore reach nested SSR frame resolutions — see the note in `app/utils/agent-prefill.ts`. Cross-origin frame resolutions additionally strip cookies/credentials.
- Client-entry props are JSON-serialized. Since remix #12125 (build `57ecca4cba`) elements in `children`/`fallback` may carry `css()` mixins (including mix arrays) and hydrate; `on()`/`ref()`/custom `createMixin()` mixins still cannot cross. `app/ui/client-entry-serialized-props.test.browser.tsx` is the app-level guard for that path; since #12233 (`0add353d`) it also covers a nested `clientEntry()` passed in `children`, which hydrates as its own boundary. Follow constraint 5 in `.opencode/skills/learned/remix3/references/remix3-frame-cliententry/cliententry-lifecycle.md`, and extend that test if a client entry again passes element props or nested entries.
