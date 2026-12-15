# Remix 3 Route Relocation & Form Validation Upgrade

**Source:** `remix-route-relocation`

Use this skill when relocating a Remix 3 route between route trees (e.g. from admin sidebar to top-level), upgrading form validation from URL-redirect to `parseSafe` + `context.render()`, or wiring a standalone webhook/API/SSE route into the admin sidebar.

## Route Relocation Checklist

When moving a route from one tree to another (e.g. `adminRoutes.admin.foo` → `routes.foo`):

### 1. Route Definition (routes.ts)

- [ ] Move the route entry to the target tree
- [ ] Remove from the source tree
- [ ] Verify path nesting — `route('foo')` under top-level produces `/foo`
- [ ] Keep the old URL alive when anything may hold it (bookmarks, stale SSE tabs): leave a
      same-origin redirect in the source tree —
      `Location: '/admin' + context.url.pathname + context.url.search`.
      Always prepend a fixed prefix; never use the raw `pathname` as the whole Location.

### 2. Router Mapping (router.ts)

- [ ] Update `router.map(<newRouteRef>, <controller>)` to reference the new location
- [ ] Add a test proving a **static** child (`create`, `events`) hits its own handler — an SSE `events`
      route must return `text/event-stream`, not the `:id` resolver's redirect. Declaration order is
      irrelevant: route matching sorts by specificity (`route-pattern` `matchAll`).

### 3. Navigation Updates

- [ ] Add to target nav: main navbar (`NAV_SECTIONS`), sidebar, or both
- [ ] Remove from old nav location
- [ ] Remove from the old nav registry if applicable (`ADMIN_NAV_GROUPS` in `app/ui/navigation.ts`;
      its `AdminNavItem` union and icon `Record` derive from it)
- [ ] Update `app/ui/navigation.ts` — `ROUTE_LABELS` maps URL paths to breadcrumb labels and is
      derived from `ADMIN_NAV_GROUPS` for every sidebar page

### 4. URL String Audit

Run: `grep -r "old/path" app/` — update every occurrence:

- [ ] Controller: redirect `Location` headers
- [ ] Page component: `ADMIN_BASE` constant, form `action` attributes, cancel links
- [ ] Form components: `action` attributes, cancel URLs
- [ ] ClientEntry/asset files: fetch URLs, `window.location.href` navigations
- [ ] Tests: route references, URL constants, assertions
- [ ] **Relative import depth:** `git mv` one directory deeper adds a `../` to every relative
      import (`app/actions/foo/create/` → `app/actions/admin/foo/create/` changes `../../../` to
      `../../../../`). Typecheck reports these as `TS2307`. For `public/` client entries see
      `remix3-build-and-tooling` → `references/remix3-build-and-tooling/assets-and-cli.md`.

### 5. Frame Removal (if leaving frame layout)

When moving from admin frame sidebar to full-page `Layout`:

- [ ] Replace `renderAdminPage(context.render, 'key', ...)` with `context.render(<Layout title="Page Title"><PageComponent ... /></Layout>)`
- [ ] Import `Layout` from `app/ui/layout.tsx` instead of `renderAdminPage`
- [ ] Remove all `data-rmx-target={frames.*}` attributes from links
- [ ] Remove `frames` import from page components
- [ ] Change `<a data-rmx-target={...}>` to plain `<a href={...}>` (full page navigation)

## Form Validation

When upgrading form validation from URL-redirect to `parseSafe` + `context.render()`, see the full detailed pattern in:

> **`form-error-handling-remix3`** — covers `parseSafe` schemas, `issuesToFieldErrors`, error styling, checkbox preservation, DB constraint re-rendering, `coerce.number()` pitfalls, grid state preservation, wizard POST state, and testing.

The relocation-specific checklist below covers what to verify after the validation upgrade.

## Code Review Checklist

After route relocation + validation upgrade, verify:

- [ ] `npm run typecheck` passes
- [ ] `npm test` — all tests pass
- [ ] `grep -r "old/path" app/` returns no stale references
- [ ] No `data-rmx-target` attributes remain in relocated page components
- [ ] Every text input has `inputErrorStyle` + `fieldErrorStyle`
- [ ] Required DB fields have corresponding `minLength(1)` in schema
- [ ] DB error catch blocks re-render with user-friendly message (no re-throw)
- [ ] `app/ui/navigation.ts` entry updated for the new path (sidebar page: `ADMIN_NAV_GROUPS`;
      otherwise the explicit `ROUTE_LABELS` map)
- [ ] Preserve each handler's redirect status: `redirect(url)` from `remix/response/redirect`
      defaults to **302**. A frame-PRG handler that previously returned an explicit **303** must
      keep it (`new Response(null, { status: 303, ... })`); a status assertion in the test catches
      the regression.
- [ ] Admin-only SSE: auth-only guards over-permit (the auth-only `requireSseAuth()` export was removed; app re-checked 2026-10-14). Use a role-aware guard returning
      plain 401/403 — not `requireAdmin`, whose redirect/HTML breaks `EventSource`. This repo's
      `requireAdminSseAuth()` (`app/middleware/sse-auth.ts`) is the pattern; see
      §"Standalone Route with Admin Sidebar Integration" below.

## Standalone Route with Admin Sidebar Integration

**Source:** `remix3-standalone-route-admin-sidebar`

**Extracted:** 2026-06-23
**Context:** Adding external-facing routes (webhooks, API endpoints) to a Remix 3 app while linking them from the admin sidebar

### Problem

Routes that are not nested under the admin route tree (registered via `router.get()`/`router.post()` directly, not via `router.map(routes.admin.xxx)`) cannot use `renderAdminPage()` because the admin layout uses Frame-based navigation (`X-Remix-Target`). Attempting to render a standalone page through `renderAdminPage()` causes crashes or blank pages.

Additionally, SSE endpoints linked from admin pages need authentication, but `EventSource` cannot follow HTTP redirects (302) — standard `requireAuth()` silently breaks SSE connections.

### Solution

#### 1. Register standalone routes outside the route tree

Direct registration via `router.get()`/`router.post()` and `router.map()` composition of multiple named route-tree exports is covered by the vendor `remix` skill and guide chapter 02 ("Mapping controllers"). See also the CLI route-tree discovery note in `remix3-build-and-tooling` (`references/remix3-build-and-tooling/assets-and-cli.md`).

```tsx
// app/routes.ts — export standalone routes separately
export const myRoute = get('/my-path')
export const mySseRoute = get('/my-path/events')

// app/router.ts — wire directly
import { myRoute, mySseRoute } from './routes.ts'
import { myHandler, mySseHandler } from './actions/my-feature/controller.tsx'

router.get(myRoute, myHandler)
router.get(mySseRoute, mySseHandler)
```

#### 2. Link from admin sidebar with `iframeNav: false`

In `app/ui/admin-layout.tsx`, add the standalone route as a nav item with `iframeNav: false` — it forces a full-page navigation instead of frame navigation (`document: true` instead of `target: frameTarget`).

#### 3. SSE endpoints need 401-auth, not redirect-auth

`EventSource` cannot follow 302 redirects. Using `requireAuth()` on an SSE endpoint causes the EventSource to silently fail when redirecting to login.

Use the repo's SSE-auth middleware (`app/middleware/sse-auth.ts`) on any non-interactive endpoint (EventSource, WebSocket). *(app re-checked 2026-10-14: the auth-only `requireSseAuth()` export was removed; the module now exports only `requireAdminSseAuth()`, which adds a 403 for a non-admin identity.)*

```tsx
export const mySseHandler = createAction<typeof mySseRoute, AppContext>(mySseRoute, {
  middleware: [requireAdminSseAuth()],
  handler: async (context) => channel.subscribe(context.request),
})
```

**Note:** This section replaces the standalone `remix3-sse-auth-401` skill. The SSE-auth middleware is the same pattern — use it instead of `requireAuth()` on any non-interactive endpoint.

Auth state check behavior (`context.get(Auth)`):

| `auth` value               | Result         |
| -------------------------- | -------------- |
| `loadAuth()` not installed | 401            |
| No valid session (`!auth.ok` or no `identity`) | 401            |
| Valid session             | passes through |
| Valid session, non-admin identity | 403 |

#### 4. Client IP extraction

For client IP extraction, use the corrected two-tier trust model — see `security-gotchas` (`references/security-gotchas/two-tier-ip-trust-model.md`). Do NOT enable `trustProxy: true` without a stripping reverse proxy; it allows client spoofing of forwarded headers.

#### 5. Rendering standalone pages

Standalone routes render their own Document + Layout — no `renderAdminPage`. This matches the standard "Document shells" / "Rendering pages through request context" patterns in guide chapter 04:

```tsx
export const myHandler = createAction<typeof myRoute, AppContext>(
  myRoute,
  {
    middleware: [requireAuth()],
    handler: async (context) => {
      return context.render(
        <Document title="My Feature">
          <Layout>
            <MyPage ... />
          </Layout>
        </Document>,
      )
    },
  },
)
```

## Route Deletion Sweep

When REMOVING a route entirely (not moving it), the reference sweep is wider than relocation — and a missed reference breaks the WHOLE test suite, not just the removed route.

### Sweep checklist (beyond relocation's items 1-4)

- [ ] `app/routes.ts` — remove the route tree AND its frame name from the `frames` const
- [ ] `app/router.ts` — remove `router.map(...)`
- [ ] `app/actions/admin/controller.tsx` — remove the re-export
- [ ] `app/ui/navigation.ts` — nav item (`ADMIN_NAV_GROUPS`; the `AdminNavItem` union and label
      derive from it)
- [ ] `app/ui/admin-layout.tsx` — icon `Record` entry (typecheck fails until it exists),
      `contentOnlyTargets`, `fullHeightTargets`
- [ ] `app/middleware/frame-redirect.ts` — remove the frame from `IN_FRAME_REDIRECT_TARGETS`
- [ ] `app/ui/navigation.ts` — remove the `ROUTE_LABELS` entry (and the nav group item if it is a
      sidebar page)
- [ ] `app/ui/verwaltung-layout.tsx` — remove the frame from `FRAME_TARGETS`
- [ ] `app/utils/frame-target.ts` — remove the frame from `getSelfFrameTarget`
- [ ] `app/middleware/skip-csrf.ts` — remove the path from `AGENT_PATHS` (SSE/agent routes)

### The two gotchas

1. **Grep by the FRAME name, not the route path.** `frames.<name>` references live in `frame-redirect.ts`, `verwaltung-layout.tsx`, and `frame-target.ts` — a `grep "old/path" app/` misses them. Sweep with `grep -rn "<FrameName>\|routes.<tree>.<key>" app/`.
2. **The test runner loads every controller transitively via the router.** A broken import in a to-be-deleted controller (e.g. it imports a file you moved) fails the ENTIRE `remix test` run with a confusing `Cannot find module ... imported from <deleted-controller>` — even for unrelated test files. Delete/repair all references before running any test, or the suite never loads.

## Remix 3: Audit for Non-Typesafe URLs

**Re-audited:** 2026-12-15 (guide chapter 02 re-audit) — production URL sweep still leaves only intentional literals: test fixtures/assertions, static asset URLs (`/favicon.svg`, `/fonts/fonts.css`), middleware pathname guards, JSDoc/comments, and `appointment-grid-test-helpers.ts`. No composed `app/actions/**/routes.ts` files exist; browser modules import the allowlisted root `app/routes.ts`, so `remix.json` `allowFiles` needs no composed-route entry (#12509). Previously 2026-11-14: the sweep converted the last production offenders: the `/lists` client API + editor/copy links, admin list links, grid context-menu `fallbackBaseHref`s, agent-events dispatch/not-found links, the appointments-new `BASE`, customer/support-agent stream submit URLs and agent card form actions, the admin/verwaltung `returnTo` prefix guards, the CSRF agent-path list, and the legacy webhook-viewer `Location` prefix.

### Problem

Remix 3's `app/routes.ts` exports a typed route tree (`routes` + `system`) whose leaf routes expose `.href()` for type-safe URL generation. Hardcoded URL strings (`href="/admin/clients"`, `` action={`/admin/clients/${row.id}`} ``) bypass that contract: a typo like `/verwaltungs` compiles and typechecks fine, and a renamed route silently breaks the link. The vendor `remix` skill documents the `.href()` mechanism but not how to systematically find the offenders.

### Solution

Sweep `app/` with these regexes (Grep tool, `*.ts*`):

```
href="/[a-zA-Z]      action="/[a-zA-Z]      src="/[a-zA-Z]
url="/[a-zA-Z]       fetch("/[a-zA-Z]       redirect("/[a-zA-Z]
href={`/             action={`/             new URL("/[a-zA-Z]
fetch(`/...          navigateFrame(`/      form.action = '/...
```

Template-literal URLs count: the last two offenders were a `fetch` whose URL was a template string for `/lists/:id`, and an `action` template for `/lists/:id/copy`, so sweep backticks as well as quotes. For a param route, build the path with `routes.lists.update.href({ id })` and keep query composition as `routes.x.href() + '?' + params`.

Convert each match to the typed tree:

- Plain route: `routes.admin.clients.index.href()` (from `admin: route('admin', { clients: route('clients', { index: get('/') }) })`)
- Param route: `routes.admin.clients.update.href({ id: row.id })` — matches `update: put('/:id')`
- Form route in the `system` tree: `system.webhookRequestCreate.index.href()` — a `form('/webhook-requests/create')` route resolves via `.index.href()`, not a bare property
- Query-string composition stays as `routes.x.href() + '?param=' + v` (the tree returns the path only)

**Exclusions — these are NOT app navigation URLs, leave them:**

- Test fixtures with fake routes: `url="/test/subscribe"` in `streams.test.browser.tsx` (no such route exists; the component under test accepts arbitrary URLs)
- Serialized-output assertion strings: `'"href":"/verwaltung/appointments"'` in controller tests asserting on rendered JSON
- JSDoc/comment examples: `` * <ConnectionIndicator url="/admin/messages/subscribe" /> ``

**Why tests keep literal URLs** (do not "fix" them into `routes.*.href()`):

- A literal request path pins the public URL contract. Building the request from `routes.*.href()` moves the test with a rename and stays green, so it can never catch a changed bookmark/API/legacy URL; a literal fails until the rename is deliberate. Use `routes.*.href()` for redirect-target assertions where the intent is "the handler chose the right route", and literals for URLs a browser or external client sends.
- Rendered-HTML assertions check serialized markup, not URL construction; deriving the expected `href` from `routes` makes the assertion tautological. Mind the escaping rule (`&` → `&amp;`): `remix3 § Tooling > Testing`→ `references/remix3-testing/testing-methodology.md`.
- Client-entry fixtures are arbitrary HTML with no backing route (`url="/test/subscribe"`, `/lists?load=1`), so there is nothing to type.
- A literal is an offender only when production code builds a URL the user will navigate to. Diagnostic probes (`route-contract-and-controllers.md` § Probe) are the opposite case: they build the path through the route tree so a rename cannot turn the probe into a 404 false negative.

Verify: `npm run typecheck` then run the touched files' tests (`npx remix test <file>`).

### When to Use

- Adding/editing nav links (`app/ui/nav.ts` `NAV_SECTIONS` / `MOBILE_ITEMS`) — use `routes.*.href()` from the start
- Building pages with `<RestfulForm>` / `<a>` / `<Frame>` targets
- After a route rename, to find links that no longer resolve
- Sweeping for hardcoded URL strings before a refactor
- Adding a standalone webhook/API/SSE route and linking it from the admin sidebar; an SSE endpoint returns 401 instead of a redirect

### Related

- `remix` vendor skill → `node_modules/remix/guides/02-routing-and-controllers.md` "URL generation with `.href()`" (authoritative; this delta is the audit workflow, not the API)
- `remix3-frame-cliententry` (`references/remix3-frame-cliententry/frame-form-action-get-route.md`) — form action paths must also resolve as GETs
