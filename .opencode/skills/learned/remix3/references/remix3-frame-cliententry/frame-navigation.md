# Frame Navigation, Views, Forms, and Lazy Frames

**Consolidated:** 2026-12-17 from `frame-navigation.md`, `frame-form-action-get-route.md`, `frame-server-view-switching.md`, `lazy-frames.md`; 2026-12-23 absorbed `remix3-client-entries/frame-prefetch-cache.md`.

**Guide 06 re-audit:** 2026-12-17 at preview release `v0.0.20261217-main-9514c0df` / source `9514c0df`; top-frame reconciliation, `data-rmx-key`, and canonical `data-rmx-reset-scroll/focus="manual"` notes refreshed. 2026-12-26 at `9ab112e2`: chapter unchanged (md5 `2f0392ba974388fc239f2c5116071f75`); fixed four app drifts (stable keyed flash slot so a leading flash banner no longer shifts frame DOM matching, `data-rmx-key` on record-switching edit/create panels, `inPlaceFrameFormAttrs` on in-place mutation forms, and addressed `flashUntilRead` preservation during prefetch). 2026-12-27: absorbed `.claude/skills/remix3-frame-reconciliation` (the keyed-slot/`data-rmx-key`/manual-reset/reused-control rules above are the consolidated source).

**Guide 07 re-audit:** 2026-12-26 at `9ab112e2` (`07-streaming-ui-with-frames.md`, md5 `4ff1d4a55730911f8d250b104fe33e31`; byte-identical across all six retained 20261221 installs and differing from the 2026-12-15 audit's old chapter 06 only by #12578 prose tightening/warning promotion and #12585 renumbering). Fixed stale reused form controls (`FilterAutoSubmit` reads `handle.frame.src` on `reloadComplete`, report1 applies `data-report1-state`, `PageSizeSelectSync` re-applies `data-current-page-size`), restored missing `data-rmx-target` on fragment controls (report1 sort/row/pagination/clear, Verwaltung clear/cancel links, admin/Verwaltung dashboard cards, sidebar breadcrumbs, webhook composer, upload/uploadnew forms, page-size forms), added GET twins `appointmentsNew.destroyResolve` + admin/verwaltung/notifications `pageSizeResolve` (removing their route-contract exemptions) and `notificationsContent` to `IN_FRAME_REDIRECT_TARGETS`. Pass frame targets to browser-renderable components as server-controller props (`frameTarget`) instead of calling the server-only `getSelfFrameTarget()` inside them: hydrated SSR/client render differences would drop the attribute. Guards: `app/frame-navigation-targets.test.ts`, `app/actions/verwaltung/report1-filter-sync.test.e2e.ts`, `app/actions/admin/admin-page-size-sync.test.e2e.ts`, extended uploads/messages UX and filter-autosubmit browser tests.

**Chapter 14 cancellation revalidated (2026-12-27 at `9ab112e2`):** `attachFrameCommitToCachedResponse()` now binds a cached prefetched response body to the navigation `options.signal` through `cancelBodyOnAbort()` (`app/assets/frame-response.browser.tsx:226-239,307-324`). The prefetch cache stores a detached clone, so unlike the fetch-managed resolver path there is no fetch consumer whose abort tears the body down; without this binding a superseded/disposed navigation left the warmed stream undecanceled. Guards: `app/assets/frame-response.test.browser.ts` §"attachFrameCommitToCachedResponse cancellation", plus the existing prefetch-cache abort tests. Other frame-resolution cancellation seams are unchanged: discarded outcomes cancel the response body before replacing it, the request manager keeps a shared fetch alive while a consumer remains and aborts it when the last leaves, and server frame subrequests inherit the enclosing request signal.

## What This Covers

The frame-navigation contract and its escape hatches. Read this when the task involves:

- The always-loaded client runtime and what removing `entry.tsx` actually changes
- Rendering a route differently inside a frame to avoid a double-load crash
- Form submissions in frames on post-#11668 builds and the `data-rmx-*` form attributes
- The client `resolveFrame(src, options)` signature and building non-GET request bodies
- `data-rmx-document` escapes for binary downloads and cross-section links
- `data-rmx-history` push/replace control
- `data-rmx-key` container resets and manual reset attributes (guide 06)
- Nested-frame POST/redirect/GET and the `frameRedirects()` middleware

For the entry's mount lifecycle, see `cliententry-lifecycle.md`. For frame-target wiring, see `frame-layout-and-testing.md`.

## Client Runtime Is Always Loaded

`app/assets/entry.tsx` (which calls `run({ resolveFrame })`) is **not** user code you toggle per page — it is the framework client runtime, and `app/ui/document.tsx` injects its `<script>` on **every** `Document` page, including pages rendered through plain `Layout` (which also passes through `Document`). Consequences:

- The frame-navigation interception, DOM swap, and hydration/reconciliation engine are **always present** once any page loads — even if that page has zero `clientEntry` components. SSR renders the full HTML; the runtime merely enhances it.
- Removing `entry.tsx` (from a page or from the asset pipeline) does **not** make that page "more SSR" — it reverts it to a no-JS page where forms/links fall back to full-document navigations (native browser behavior). Only client enhancement is gone; the server render is unchanged.
- "SSR vs client" is therefore not a global toggle. SSR is the default render path for every request; `clientEntry`/frame-nav are opt-in enhancements layered on top. Reserve `clientEntry` for genuine UX gaps (live regions, drag, focus management after swap), not SPA-style rendering.
- For cross-boundary transitions where the frame runtime must NOT intercept (uploads, downloads, login, public booking, cross-section links), use `data-rmx-document` (below) — do not disable the runtime.

## Frame Direct Render — Avoid Double-Load Crash

**Context:** A route living inside a Remix 3 `<Frame>` must render differently depending on how it is reached, or it will produce a nested Frame shell that crashes the browser.

When a Remix 3 route is backed by a `<Frame>` (via `ShellOrFragment` in a sidebar layout), a full-page GET renders `<Frame src={url} />`. The Frame then fetches the same URL. On the second request, `ShellOrFragment` detects `X-Remix-Target` and returns just the content fragment. But this double-load (shell → Frame fetch) can crash the browser when the route has heavy rendering, inline scripts, or complex state — the outer shell loads resources, then the Frame loads duplicate resources.

Branch in the route's `index` action: detect whether the request is a frame fragment (has `X-Remix-Target`), and if not, render the full page directly without going through `ShellOrFragment`'s Frame wrapper.

```tsx
import { Layout } from '../../ui/layout.tsx'
import { AdminLayout, renderAdminPage } from '../../ui/admin-layout.tsx'
import { frames } from '../../routes.ts'

async index(context) {
  // ... load data ...

  let isFrameRequest = context.request.headers.get('X-Remix-Target') === frames.adminContent
  if (isFrameRequest) {
    // Fragment mode: just the content (sidebar + page) — used by data-rmx-target navigation
    return renderAdminPage(context.render, 'support',
      <MastraChatPage messages={chatMessages} threadId={threadId} error={error} />
    )
  }
  // Full page mode: no Frame wrapper — avoids double-load crash
  return context.render(
    <Layout>
      <AdminLayout activeItem="support">
        <MastraChatPage messages={chatMessages} threadId={threadId} error={error} />
      </AdminLayout>
    </Layout>,
  )
}
```

Use when a route rendered inside a `<Frame>` with `data-rmx-target` navigation crashes/slows or duplicates resources on full-page navigation.

## Form Submissions in Frames (post-#11668)

**Context:** Migrating a render-on-error CRUD form into the admin sidebar Frame. Historically, form validation errors caused 404 GETs because the 400 HTML response created a `<Frame>` that fetched the POST URL.

**Version alert:** As of `fa6e26f90` (#11668, merged to upstream main 2026-08-12), POST forms are **intercepted by the Frame runtime like links** when `run({ resolveFrame })` is active. Make the server-rendered form frame-aware; no client-side code is needed.

```tsx
// Non-GET form: reloads the referenced frame with the submitted data
<form method="post" action="/resource" data-rmx-target="lists-content">
  <CsrfTokenInput />
  <input type="hidden" name="_method" value="DELETE" />
  {/* ... fields ... */}
  <button type="submit">Delete</button>
</form>

// GET form (filter/search): behaves like a link — browser serializes
// successful controls into the destination URL, frame reloads natively
<form method="get" action="/list" data-rmx-target="lists-content">
  <input name="q" />
  <button type="submit">Search</button>
</form>
```

Key facts (post-#11668):

- `data-rmx-document` opts the form back out to a normal document navigation.
- **Every same-section link/form rendered inside a fragment needs `data-rmx-target`**; without it the runtime falls back to the top frame and replaces the whole document. Use `getSelfFrameTarget()` in server-only UI, or pass `frameTarget` from the controller into browser-renderable components (`AdminDashboardContent`, `VerwaltungDashboardContent`, `PageSizeControl`, `WebhookComposer`) — calling the server-only helper inside a clientEntry render makes SSR emit the attribute while browser hydration drops it. Covered by `app/frame-navigation-targets.test.ts` (dashboard cards, report1 sort/row/pagination/clear, Verwaltung clear/cancel, breadcrumbs, upload/uploadnew, page-size, webhook composer); deliberate exceptions are the appointment sidebar's cross-section nav links and native logout form.
- `data-rmx-src="/frame"` overrides the URL resolved into the frame while the form `action` stays the navigation destination.
- `data-rmx-reset-scroll="manual"` preserves scroll position on push/replace. Since #11989 it does not survive traversal (Back/Forward forces `after-transition`), and the runtime reset still only scrolls the document — see `remix3-css-and-layout` → `layout-and-responsive.md` for nested containers.
- `data-rmx-key` forces a container and its client-entry state to be replaced when the key changes instead of reconciled in place (guide 06 §"Client navigation"). `app/ui/appointment-sidebar.tsx` keys its picker form by `year-week-resource_id` so the target frame's `<select selected>` values refresh rather than keeping the preserved live input; `app/actions/appointment/controller.test.ts` pins the attribute. Give other record-switching containers a `data-rmx-key` when user-edited DOM state must reset across records; ordinary navigation preserves unrelated DOM, scroll, and client state by design. The 2026-12-26 §06 re-audit found the new shared edit/create panels were missing it: switching rows while a panel stayed open preserved typed drafts and validation state across records. Keys now sit on the panel wrappers in `app/actions/client/page.tsx`, `app/actions/client/service-page.tsx`, `app/ui/admin-users-page.tsx`, `app/ui/admin-lists-page.tsx`, `app/ui/admin-offerings-page.tsx`, `app/ui/admin-offering-configs-page.tsx`, `app/ui/admin-appointments-page.tsx`, `app/ui/admin-resources-page.tsx`, and both `app/ui/admin-webhook-requests-page.tsx` panels (`webhook-edit-<id>` / `webhook-view-<id>`). Remember a `data-rmx-key` inside a clientEntry boundary is not read for boundary matching — the boundary key is only module URL + export name: put it on the server-rendered wrapper around the entry. Reproduce transfer with two records: fill a dirty draft in record 1, click edit on record 2 (accepting the dirty-form dialog), and assert inputs show record 2's values and no `aria-invalid`. Guards: `admin-users-form.test.e2e.ts`, `client-edit-form.test.e2e.ts`, `lists-ux.test.e2e.ts`, and markup assertions in `admin-users.test.ts` / `admin-lists.test.ts`.
- **Frame DOM matching is positional for unkeyed siblings — keep a stable flash slot (2026-12-26 §06 re-audit).** `diff-dom.ts` matches unkeyed elements by tag/identity at the same cursor position; inserting a new leading sibling shifts every later sibling and replaces the page subtree (losing nested scroll, focus, and DOM identity). A frame response that gained a flash banner did exactly that, replacing `[data-grid-scroll]` and resetting a scrolled grid to 0 even with `data-rmx-reset-scroll="manual"`. `app/ui/flash-fragment.tsx` now always renders a keyed `<div data-flash-slot data-rmx-key="flash">` (`display: contents`) in every fragment render, with `<FlashBanner compact />` inside only when it applies. `app/frame-targets.test.ts` pins the slot in flash and no-flash fragments; `admin-grid-scroll.test.e2e.ts` pins preserved scroll on a frame row delete. The same mechanism is why `data-rmx-key` must also be used whenever record-switching siblings can change tag/position.
- **In-place mutation forms opt out of both resets through `inPlaceFrameFormAttrs`.** Guide 06 §"Client navigation" asks for `data-rmx-reset-scroll="manual"` and `data-rmx-reset-focus="manual"` on in-place forms (favorite toggles, row deletes, undo restores). `app/utils/frame-target.ts` exports `inPlaceFrameFormAttrs`; the 2026-12-26 audit applied it to every row/selection mutation form (client/service grids, admin users/lists/messages/offerings/offering-configs/appointments/resources/webhook-resend/chatlog/uploads/uploadnew deletes, the shared undo notice + inline undo notice forms, `/lists` sidebar copy/delete/restore, and the uploads bulk-delete form). Keep filter/search GET forms on the default reset; `app/ui/page-scroll-reset.browser.tsx` mirrors the runtime submitter→form lookup, so a form-level attribute covers its submit buttons.
- Submitter overrides (`formmethod`, `formenctype`, `formtarget`) take precedence.
- **Frame reconciliation preserves live form-control values.** Reused `<input>`/`<select>` nodes keep the previous user-visible value over the new response's `defaultValue`/`selected`; a frame-targeted clear/reset link or URL change must re-apply the server value in `reloadComplete` (read `handle.frame.src` or a server-emitted state attribute, never trust `input.value`) — see `frame-layout-and-testing.md`. `FilterAutoSubmit`, `Report1FilterAutoSubmit`, and `PageSizeSelectSync` own the current app seams.
- **Mutation paths that become a frame `src` need a same-path GET twin** (`*Resolve`) and route-contract cover; `/appointments/new/:id` (`appointmentsNew.destroyResolve`) and the admin/verwaltung/notifications `page-size` routes are the latest. `frameRedirects()` follows same-section PRGs for the six targets plus `notificationsContent`.
- The `resolveFrame` client resolver must forward `formData`/`method`/`encType` (see the next section).
- The server action must return a frame fragment (or redirect) so the targeted frame renders correctly.

### Detached submitters: #11987 + #12391

#11987 ("resolve form navigation when submitter is detached before navigate fires"; installable build `48b54a55`) indexes pending submissions by form **and** submitter, so `getSourceForm` can resolve a button whose `.form` is `null` once it has been detached. The submitter index is populated inside `onFormData`, which must ignore `formdata` snapshots taken by user submit handlers while accepting the native post-dispatch snapshot. Since #12391 the guard checks the submit event's `currentTarget` rather than its `eventPhase`: `if (event.currentTarget !== null || event.defaultPrevented) return` (`frame.ts:2773` at `d0a8767a`), because Firefox could retain a nonzero `eventPhase` after native submit dispatch ended. This preserves form, submitter, native `FormData`, and submitter overrides even when the submitter is removed before `navigate`.

Probe history: Firefox (Playwright build 142, 2026-10-15) previously fired native `formdata` while the submit event was still at **AT_TARGET (eventPhase 2)**, so the old `eventPhase` guard discarded the snapshot and a detached-submitter GET form fell through to a full document navigation. #12391 fixes that path; `app/actions/admin/frame-form-detached-submitter.test.e2e.ts` now asserts the in-frame reload on both Chromium and Firefox instead of keeping a Firefox smoke-only branch.

## Client resolveFrame Signature (ResolveFrameOptions)

**Context:** The `entry.tsx` client asset implements `resolveFrame` (passed via `run({ resolveFrame })`) so the Frame runtime can fetch frame content on the client. This signature is version-pinned and breaking — upgrading the pinned Remix build to post-#11668 requires the options-object form or `npm run typecheck` fails.

**Since the `b4a0aa9a` pin the app delegates request construction to `defaultResolveFrame` (remix #12249).** `app/assets/frame-response.browser.tsx` calls `defaultResolveFrame(url.href, options, { fetch })`; the vendor default owns form encoding, `Accept`, `X-Remix-Frame`/`X-Remix-Target`, `Content-Type`, `same-origin` mode, hash stripping, and 5xx/non-HTML-3xx/4xx rejection. The app-only policy lives in the `fetch` override (one-shot `X-Agent-Prefill`, `cache: 'no-store'`) and in the exported `classifyFrameResponse(response, { target, mode })`, which is total over every response:

| Response | Navigation outcome | Prefetch outcome |
| --- | --- | --- |
| `redirected` + target | `document-navigation` (`window.location.assign(response.url)`) | `navigated` (no side effect) |
| `401` (any body) | `login` | `navigated` |
| `5xx` (any body) | `recovery-card` | `navigated` (never warmed) |
| HTML `3xx`/`4xx` | `render` | `render` (validation fragments are warmable) |
| 2xx non-HTML, or non-HTML `3xx`/`4xx` | `non-html-error` (console report + card) | `navigated` |
| 2xx HTML / missing Content-Type | `render` | `render` |

Key facts:

- **`defaultResolveFrame` rejects before the app policy can see the response.** It throws a plain `Error` for every `5xx` and every non-HTML `3xx`/`4xx`, carrying only status/statusText. The app's `fetch` override keeps a reference to the response it returned, and the `catch` calls `classifyFrameResponse` on that captured response. Fixing this by parsing the error message would be fragile; keep the capture.
- **Deliberate in-frame error pages must not return 5xx.** `classifyFrameResponse` discards every 5xx body in favor of the recovery card before the frame can render it. A controller that renders a real inline error state (upstream unavailable, form-level upstream failure) must use a non-5xx HTML status for frame-targeted requests, e.g. `status >= 500 && isFrameTargeted(context.request, frames.adminContent) ? 200 : status`, while keeping 502 on the full document. Regression: `/admin/clients-service` in `app/actions/client/service-controller.tsx`, `service-controller.test.ts`, and `service-unavailable.test.e2e.ts`.
- **A rejecting response is already fetched but not consumed.** Returning the recovery card or error card discards it; do not return that `Response` as frame content.
- **Prefill consumption stays app-owned.** The header is injected in the `fetch` override (base64 JSON). It is deleted after an accepted `response.ok` navigation only; a prefetch and every 4xx/5xx keep it for the real navigation.
- **Cross-origin *sources* still document-navigate** via `isSameOriginFrameSource` before delegation. Cross-origin *redirects* are now rejected by the vendor's `same-origin` fetch mode (a network error surfaced on the runtime error channel) instead of being followed when CORS allowed it. No app route redirects a frame cross-origin; the redirects that matter (`/auth/login`, cross-section PRG) stay same-origin and still hit the `response.redirected` bail.
- `ResolveFrameOptions` exposes `target`, `formData`, `method`, `encType`, `signal`, `navigationType`, and `from` — no positional args. Since #12306 the old `transition` field is gone: `navigationType` is the effective history behavior (`push`/`replace`/`traverse`/`reload`), `from` is the original `NavigationHistoryEntry`, and both are absent for independent loads and reloads.
- The runtime does **not** decode `_method`; the `methodOverride()` middleware in `app/middleware/root.ts` stays responsible for that. (Since upstream #11607 the app's hand-rolled `app/middleware/render.tsx` was replaced by the conventional `render({ assets })` from `remix/middleware/render`.)
- Returning a `Response` directly (instead of a `FrameContent` fragment) remains the supported path for streaming SSE/agent frames; the error-card outcomes still return `FrameContent`.
- Since #11607 the server `resolveFrame` lives in the conventional render middleware (`@remix-run/render-middleware/dist/lib/render-ui.js`): it forwards `X-Remix-Frame`/`X-Remix-Target`/`X-Remix-Top-Frame-Src`, strips hop-by-hop and `sec-fetch-*` headers, and always re-fetches the frame src with **GET** — `formData`/`method`/`encType` remain client-side `ResolveFrameOptions` concerns only.

Tests: `app/assets/frame-response.test.browser.ts` covers delegation (headers/mode/URL), encoding parity, the 401/5xx/4xx/prefetch table on `classifyFrameResponse`, prefill injection/consumption, and the never-settling navigated outcomes.

Use when `npm run typecheck` reports `ResolveFrame`-related errors after bumping the pinned `remix` build, writing a custom client `resolveFrame`, debugging missing request bodies on non-GET frame navigations (urlencoded forms silently losing data), or when the resolver's encoding drifts from the runtime default after a pin bump.

## Same-Document View Transitions Around Frame Commits — `defaultResolveFrame` Commit Hook

**Context:** Wrapping a frame swap (`frame.reload()`, link/form navigation) in `document.startViewTransition()` so changed rows/cards cross-fade or move. Checked 2026-11-17 (`@remix-run/component` 1.2.0); re-pinned 2026-12-05 at `v0.0.20261210-main-d0a8767a` (source `d0a8767a`; `@remix-run/component` 1.4.0 is byte-identical to 1.3.0, with no commit-hook API change).

The public `FrameHandle` surface still exposes only `src`, `reload()`, `replace()`, and two lifecycle events (`remix/src/component/README.md` § Frame Handles):

- `reloadStart` — a `FrameReloadStartEvent` (request details plus a `finished` promise) dispatched when a direct reload begins, before the fetch (`notifyReloadStart` called at `@remix-run/component/src/runtime/frame.ts:878`; definition at `:767`); inherited reloads start at `startInheritedReload` (`:912`) and dispatch at `:945`.
- `reloadComplete` — dispatched when the active reload settles, including cancellation/failure (`:976` via `finishReload` at `:970`/`completeInheritedReload` at `:965`). Since #12183 a superseded direct reload finishes aborted without a `reloadComplete`; each direct reload gets its own `reloadStart`, and the newest one receives the completion.

Initial lazy-frame viewport loads and viewport retries do **not** dispatch a `reloadStart`/`reloadComplete` pair; only explicit and ancestor-driven reloads do (see `references/remix3-frame-cliententry/frame-navigation.md`).

Lifecycle events still cannot bracket the DOM commit, but since **#12249** there is a supported commit hook — on `defaultResolveFrame`, not on `FrameHandle`/`reload()`:

- `defaultResolveFrame(src, options?, overrides?)` is exported from `remix/component`; `overrides.commit(commitFrame, { to, response, signal })` wraps rendering. `commitFrame()` starts the default commit once and resolves after the update, including history URL, scroll, focus, and followed redirects. Wrap it in `document.startViewTransition(commitFrame)` for a same-document transition.
- `to` is the resolved destination after redirects; `options.navigationType`/`options.from` still describe the original navigation (redirects preserve the original entry). The callback's `signal` covers cancellation/supersession; a callback that returns or throws without calling `commitFrame()` falls back to the default commit, and callback errors reach the runtime's error channel.
- Return the response directly from the resolver: the callback is keyed by that `Response` identity, so cloning or replacing it loses the callback. The body stays streamed; navigation may finish while the wrapper awaits an animation.
- Starting the transition on `reloadStart` is still wrong (the snapshot predates the response), and `startViewTransition(async () => { await frame.reload() })` still holds the update phase for the whole request.
- A `MutationObserver` around the frame subtree remains rejected: it re-enters for unrelated mutations, has no ordering guarantee against reconcile, and produces duplicate/partial snapshots.

**App implementation (since the `b4a0aa9a` pin; page fade added 2026-12-25):** `app/assets/frame-response.browser.tsx` now delegates to `defaultResolveFrame(..., { fetch, commit })`, so the commit hook is live, and exposes `attachFrameCommitToCachedResponse()` so a prefetched response claimed by `app/assets/entry.tsx` passes through `defaultResolveFrame` with a cached-response `fetch` override — without it, prefetched/link-hover navigations bypass the commit callback entirely (the callback is keyed by the response identity). That helper also binds the cached body to the navigation signal and cancels it if the navigation aborts before rendering. `app/assets/frame-transition.browser.ts` owns the commit policy (`createFrameCommit`):

- **Priority:** `createFrameCommit(options)` runs specific transitions before the page fade: admin-lists region morph, then client-edit type morph, then page-level sequential fade. A source URL that makes a specific commit truthy but not applicable (e.g. leaving `/admin/clients` or `/admin/lists` for another admin page) falls through to the page fade instead of committing plainly.
- **Admin-lists candidate:** admin lists grid ⇄ edit/create panel (`/admin/lists`, target `admin-content`). The URL toggles an `editing`/`creating` parameter, so `shouldAnimateAdminListsPanel(options, to)` compares `options.from.url` with `to` and needs `options.navigationType` to be a real navigation (absent for reloads). Pagination, filter/search, reload, form saves (same panel parameter), other frame targets, and independent reloads stay instant. `createAdminListsPanelCommit` only attaches the callback for a navigation-driven `admin-content` load.
- **Page-level fade candidate:** `shouldAnimatePageTransition(options, to)` requires a real push/replace/traverse navigation, GET with no formData, a same-origin `from`, and a pathname change between `from` and `to` (query-only updates such as pagination/filter/panel toggles stay instant). Allowed targets are `undefined` (top-level shell) and `adminContent`/`listsContent`; redirect responses (`response.redirected` or `X-Remix-Redirect-To`) commit plainly. `app/ui/layout.tsx`, `legal-pages.tsx`, and `scaffold-home-page.tsx` mark `<main>` with `data-frame-transition-page="document"`; `sidebar-layout.tsx` and `lists-layout.tsx` mark their content `<section>` with `="content"`. The commit names exactly one marker (`app-page-content`), re-applies it in the new snapshot, and cleans every marker name on settle. `app/ui/document.tsx` implements the sequential fade (`80ms` old fade out, `160ms` new fade in after an `80ms` delay, `fill-mode: both`, `mix-blend-mode: normal`; group animation off; explicit reduced-motion override on the named pseudo-elements because named selectors outrank `*`).
- **Scoping:** `app/ui/admin-lists-page.tsx` marks both root branches with `data-frame-transition-region="admin-lists"` (constant contract in `app/utils/frame-transition.ts`; it is server HTML, so it exists in both snapshots). The callback sets `view-transition-name: admin-lists-content` on the one region immediately before `startViewTransition()` and re-applies it inside the update callback after `commitFrame()` (the new root is a re-created node). It removes the name when the transition settles, guarded by an `activeTransition` token so a superseded transition cannot clear a newer one's name.
- **Scoped root:** `app/ui/document.tsx` hides `::view-transition-old(root)`/`new(root)` only under `html[data-frame-transition]`, which the callback sets immediately before starting and removes when settled. Without it the whole viewport cross-fades; with it the unchanged header/sidebar keep painting. The attribute is set only after the `prefersReducedMotion()` and API checks, so reduced-motion users never see a partially applied gate.
- **No stall:** the update callback starts `commitFrame()` first, then awaits it before the new snapshot; the callback's trailing `await viewTransition.finished` is post-commit work the runtime does not wait for (`commitFrameResponse` races `started`). `signal` abort calls `skipTransition()`; `ready` is observed to avoid an unhandled rejection. A missing or ambiguous region (not exactly one) and a refused `startViewTransition` both fall back to a plain commit exactly once.
- **Feature gate is the API, not the engine.** Playwright Firefox 162 reports `document.startViewTransition` and `CSS.supports('view-transition-name: root')`, and supports cross-document `@view-transition` too. Do not engine-gate the commit hook.

Tests: `app/assets/frame-transition.test.browser.ts` (decision matrix, every fallback, name cleanup, re-applying the name after a swapped page marker, no-stall with a never-resolving `finished`), `app/ui/view-transitions.test.e2e.ts` (real runtime: prefetched login→register page navigation starts one page transition, names the page region, settles/cleans up), and `app/actions/admin/lists/lists-frame-transition.test.e2e.ts` (real runtime: one transition per grid ⇄ editor swap, no document load, cleanup after settle).

Never reach into the internal `onCommit` option (`frame.ts:373`, invoked at `:544`/`:609`), which is not exported; use the exported commit override.

Status: admin-lists panel region swap, client-edit row ⇄ badge morph, and page-level sequential fades are animated. Query-only updates, form submits, reloads, redirects, and nested panel/step frames stay instant by design.

## data-rmx-document: Binary Downloads & Cross-Section Links

**Context:** Links inside Frame contexts to binary download endpoints or to a different Frame-relay section crash or freeze the browser when the frame router intercepts them.

Remix's frame router intercepts `<a>` clicks, fetches the URL with `Accept: text/html` + `X-Remix-Frame: true`, and parses the response as a component tree. Two failure modes:

1. **Binary download → DOM crash**: Clicking a link to a PDF/CSV/ZIP endpoint makes the router try to mount the binary response as HTML, producing `Node.insertBefore: Cannot insert a Text as a child of a Document`. The same URL works on reload because full-page navigation skips the frame router.
2. **Cross-section link → 100% CPU loop**: A plain `<a>` navigating to a different Frame-relay section triggers a frame-resolution loop (destination returns another `<Frame>`, which resolves to another...). Symptoms: server returns 200 for all requests, the tab pegs at 100% CPU and freezes, clientEntry data fetches never fire.

The `data-rmx-document` attribute tells the Remix navigation runtime to skip frame interception for that link (`navigation.ts: if (linkElement.hasAttribute('data-rmx-document')) return`), forcing a normal document-level navigation:

```tsx
<a href={routes.export.pdf.index.href()} data-rmx-document>PDF herunterladen</a>

<a href={`/lists?load=${row.id}`} target="_top" data-rmx-document>{row.description}</a>
```

### Guard the controller against frame requests

If the URL is reached directly while inside a frame, the request still carries `X-Remix-Frame: true` — **do not bare-redirect to the same URL**. `fetch()` preserves custom headers across same-origin redirects, so the frame fetch re-requests with `X-Remix-Frame: true` and the controller 302s again: the chain loops until the browser aborts (~20 hops → `NetworkError when attempting to fetch resource`), with the `frameRedirects()` middleware depth-follow stacking ~10 more server-side requests per browser hop. Seen in production 2026-08-30 on `/verwaltung/users-export`; `users-pdf` still ships the latent loop.

The client bail (`frame-response.browser.tsx`: `if (response.redirected && options?.target) window.location.assign(response.url)`) only fires when the frame fetch has an `X-Remix-Target`. Top-frame resolutions (links/forms without `data-rmx-target`) never bail — they render whatever HTML the fetch returns.

Safe shim: redirect once to a **marker URL** whose handler renders HTML when framed (terminating the chain) and the binary when not:

```tsx
const MARKER = 'frameDownload'
async index(context) {
  let url = new URL(context.url)
  if (hasDownloadParams(url)) {
    if (context.request.headers.get('X-Remix-Frame') === 'true') {
      if (url.searchParams.get(MARKER) === '1') {
        return renderPageFragment(...)          // terminates the chain
      }
      url.searchParams.set(MARKER, '1')
      return redirect(url.href)                 // one hop only
    }
    return downloadPdf(context, url.searchParams)
  }
  return renderPageFragment(...)
}
```

Target-ful frame clients then bail to a full-page navigation of the marker URL (no frame headers → binary downloads); target-less fetches degrade to rendering the page fragment. For the download trigger itself, prefer `data-rmx-document` **on the form** (as of #11668 forms are intercepted like links): native navigation hands the attachment to the browser's download manager without leaving the page — no shim needed on the happy path.

**Since #11940** the browser navigation listener also steps aside when `event.downloadRequest != null` and for hash-only changes (`event.hashChange` with no pending frame reload) (`@remix-run/component` `src/runtime/navigation.ts`, `startNavigationListener`). A link carrying the native `download` attribute therefore needs no `data-rmx-document`; the escape is still required for an attachment endpoint reached by a plain link or form with no `download` attribute. Also, a hash-only change no longer triggers a frame reload, so in-frame `#fragment` deep links are handled entirely by the browser.

### Conditionally apply `data-rmx-document` in shared navigation

For components rendered across sections (e.g., MainNav), apply `data-rmx-document` only when the destination section differs from the current section. This preserves fast frame-based navigation within the same section:

```typescript
let currentPath = new URL(getContext().request.url).pathname

let isCrossSection = (href: string) => {
  if (!currentPath || !href || href === '/') return false
  let linkSection = href.split('/')[1] || ''
  let currentSection = currentPath.split('/')[1] || ''
  return linkSection !== currentSection
}
```

```tsx
<a href={item.href} {...(item.href && isCrossSection(item.href) ? { 'data-rmx-document': '' } : {})}>
  {item.label}
</a>
```

## data-rmx-history Attribute — push vs replace

**Context:** Controlling how a Frame or form navigation updates the browser's history entry, added in `b23ecbed2` (#11670, merged upstream 2026-08-12).

`data-rmx-history="push" | "replace"` on `<a>`/`<form>` overrides the runtime's default history behavior. Resolution order lives in `navigation.ts` `getReplaceHistory`:

- `data-rmx-history="replace"` → `replaceHistory = true`
- `data-rmx-history="push"` → `replaceHistory = false`
- **No attribute** → the runtime default:
  - Links: `false` (push)
  - Non-GET forms whose destination equals the current URL: `true` (replace — avoids a duplicate entry); if a form submission targets a different URL it pushes
  - GET forms behave like links (values live in the URL)

The `link` mixin exposes the same control as `link({ history: 'replace' })`, and the attribute is accepted on both anchors and forms in `dom.ts` (`PartialAnchorHTMLProps`/`FormHTMLProps`).

For a `<form method="post" data-rmx-target="...">` whose action equals the current frame URL, the runtime already replaces the history entry by default — a server 302 redirect loop (PRG) won't stack history entries. Use `data-rmx-history="push"` if you intentionally want the destination to occupy a new entry.

Verification: see `b23ecbed2` — `packages/ui/src/test/navigation.test.ts` asserts `replaceHistory` outcomes for both explicit and attribute-driven cases.

### Interrupted pushes replace their unrendered entry (#12240)

**Since #12240** `startNavigationListener` records the key of a push entry that committed before its page rendered. When another navigation interrupts it — a second link click, form submit, or `navigate()` — the interrupting navigation replaces that entry instead of pushing a second one, so Back returns to the page the visitor actually saw. Without this, an interrupted push leaves a history entry for a URL that never rendered.

**Since #12248 / #12408** that bookkeeping lives inside the navigation listener in `run.ts` (`unrenderedEntry` at `:424`, set on an interrupted push at `:473`/`:586`, consumed by the `currententrychange` guard at `:532`); the standalone coordinator type was removed when the frame renderer was separated from the standalone navigation helpers. The guard fixes a reentrancy hole: a `currententrychange` listener that starts another navigation while Remix updates the current history entry no longer starts a stale frame reload. It also reuses an unrendered history slot across repeated interruptions and preserves a rendered page in history before its response stream finishes. App call sites are unchanged; `lists-frame-history.test.e2e.ts` covers the interrupted-push contract.

The same commit routes `data-rmx-history="replace"` links and GET forms through the Navigation API precommit path where it exists: `precommitHandler` calls `NavigationPrecommitController.redirect(url, { history: 'replace' })`, replacing the in-flight entry before commit. POST forms already did this; browsers without `NavigationPrecommitController` keep the `preventDefault()` + replace-`navigate()` fallback. With precommit the navigation is redirected rather than cancelled, so a replace-mode `navigate()` promise settles instead of rejecting solely because the entry was replaced.

App checks (re-checked 2026-12-15): the GET filter forms carrying `data-rmx-history="replace"` are admin lists/users/resources (via `GridFilterBar` `history="replace"`), messages, offering-configs, uploads, the client grid and service grid, the lists sidebar search, and settings; `app/actions/scroll-restoration/public/scroll-restoration.tsx` uses replace-mode `navigate()`. `app/actions/admin/lists/lists-frame-history.test.e2e.ts` holds an editor response open, interrupts it with a second row, and asserts no history entry for the first URL plus a Back return to the grid (Chromium).

## Post-Form PRG Redirects in Nested Frames — Bail vs. Stale src

**Context:** A grid CRUD form (e.g. activate/deactivate a user) posts inside a nested agent panel frame (agent-events-panel / support-agent-panel). The controller redirects (PRG). Two distinct failure modes.

### Failure 1 — Redirect bail tears down the host

`resolveFrameResponse` (`app/assets/frame-response.browser.tsx`) does
`if (response.redirected && options?.target) window.location.assign(response.url)`.
A frame-targeted form POST's browser `fetch` follows the 302 → `response.redirected`,
so the client performs a **top-level** navigation to the redirect destination. When the
host page is `/admin/agent-events` and the destination is `/admin/users?…`, the whole
host "agent dialog" disappears.

**Fix:** wire a server-side `frameRedirects()` middleware into the router stack, scoped
to the frame targets that should follow in-frame (admin-content, lists-content,
agent-events-panel, support-agent-panel, settings-panel, appointments-new-content) and
only when the destination stays inside the request's top-level URL section. It
re-fetches a same-origin redirect destination as a GET `X-Remix-Frame`/`X-Remix-Target`
fragment and returns it, so the client never sees a 3xx → no bail. Cross-section
destinations (e.g. settings' delete-account → `/auth/login`), cross-origin targets, and
the redirect-depth limit return the redirect unchanged (the client bail handles them).

It must run **outside** `session()`: the session middleware persists a flash only when
the outer response unwinds, so a follow inside it re-reads the pre-redirect session and
drops every in-frame PRG flash. The memory test store does not mask this (it snapshots
`session.data`); tests that only inspect the saved flash did. Because the reorder puts the
follow after the redirect's session save, the follow must also inherit the redirect's
`Set-Cookie` (session ids can rotate) and re-emit it on the final response.

```ts
// app/middleware/root.ts — outside session()
createMiddleware(..., frameRedirects(), session(cookie, storage), ...)

// app/middleware/frame-redirect.ts
if (context.request.headers.get('X-Remix-Frame') !== 'true' || target == null) return response
if (!IN_FRAME_REDIRECT_TARGETS.has(target)) return response
if (!isRedirectResponse(response)) return response
if (!sameSection(context.url, destination)) return response
// re-fetch destination as a frame GET fragment → return it
```

### Failure 2 — Stale frame src → 404 after the in-frame redirect

After the in-frame follow, `navigation.ts` sets `frame.src = state.src` — the **POST
action URL** (e.g. `/admin/users/2/toggle-disabled`). `redirectedTo` is only populated
when the response is marked `redirected` (it isn't — the middleware returned a 200
fragment), and the runtime only reconciles `frame.src` for the **top** frame
(`if (redirectedTo && frame === topFrame)`). So a nested subframe keeps the POST URL as
its `src`, and a later `frame.reload()` (e.g. the agent `workflow-finish` reload) does a
GET on a POST-only route → **404 / "Not Found"**.

**Fix:** the middleware reports the destination (`X-Remix-Redirect-To` header) and the
client `resolveFrame` (`app/assets/entry.tsx`) reads it and sets the target frame's
`src` to the destination:

```ts
// app/middleware/frame-redirect.ts — on the returned fragment
frameResponse.headers.set('X-Remix-Redirect-To', destination.href)

// app/assets/entry.tsx — inside run({ resolveFrame })
if (result instanceof Response) {
  let dest = result.headers.get('X-Remix-Redirect-To')
  if (dest && options?.target) {
    let frame = app.frames.get(options.target)
    if (frame) frame.src = dest
  }
}
```

### Vendor constraints

- `data-rmx-src` does **not** fix this for POST forms: the resolver fetches `frame.src`
  (not the form `action`), so pointing it at the grid URL would send the POST to the
  wrong URL. It only works for links.
- The runtime only reconciles `frame.src` on redirect for the top frame; nested
  subframes must be reconciled by the app.
- Server-side grid tests do not send `X-Remix-Frame`/`X-Remix-Target`, so wiring
  `frameRedirects()` will not disturb them — only the browser frame path changes.
- Verify with a router-level test that the in-frame follow returns a `200` fragment (not
  a bare `302`) carrying `X-Remix-Redirect-To`, plus a browser e2e driving the
  confirm-gate → resume → reload path (no 404).

(Version-dependent: the top-frame-only `src` reconcile and the `resolveFrameResponse` redirect bail are remix/component runtime behavior — re-check against the pinned vendor source before relying on it.)

## Frame Failures, Complete-HTML Rendering, and Interception Limits

**Re-validated (2026-12-15 at `v0.0.20261215-main-8c0f8106`):** vendor anchors re-checked against the installed component/render-middleware from the current preview release (runtime sources unchanged since `d7c59639`; chapter 06 byte-identical across every retained install, md5 `c52b8f8b82413e447a0bee62c65286cf`). The 2026-12-15 §06 re-audit found one app drift on the server-cancellation side (the new clients-service HTTP adapter did not forward the frame request signal; fixed in `app/data/clients-service.ts` with `AbortSignal.any([timeout, callerSignal])` and controller forwarding) and one client-prop drift (`AppointmentTitleAutocomplete` uncontrolled `defaultValue`; see `frame-layout-and-testing.md`). Anchors at this build: `@remix-run/render-middleware` `dist/lib/render-ui.js:12` (`internalFrameRequests = new WeakSet()`), `:66` (`onError = internalFrameRequests.has(request) ? () => {} : options.onError`), `:92` (`await pendingShells.get(response.body)`), `:112` (`trackShell`), `:191` (`followFrameRedirects`), `:202` (`.add(request)`), and `:163`/`:200` (request signal). Component anchors: default `onError` at `dist/server/stream.js:178`, `defaultResolveFrame`'s throw at `:333`, the deferred-frame batch catch at `:1818–1846` (`:1828`, `:1846`), `renderToString` at `:1887`, and `renderToStream`'s abort plumbing at `:177`/`:185`. The #11941 suppression path is unchanged: only the renderer's own `followFrameRedirects` subrequests are silenced, so top-level and browser-initiated frame render failures still reach `onError`. Since #12153 `render()` awaits the shell before returning, so a root or blocking-render failure rejects `router.fetch()` (see the failure contract below). The app-side chapter-12 audit (2026-11-28) pinned that boundary in `app/utils/server-boundary.test.tsx` and made the fatal fade cancellation-safe; re-check both after a bump.

**Re-validated (2026-12-21, §14 review follow-up):** at pin `4d083615`, `fetchFrameResponse()` cancels every response body whose outcome is not `render` before swapping in a recovery card, login bail, or document navigation (`app/assets/frame-response.browser.tsx:190–197`, helper `:231–237`); `render({ onError: reportRenderError })` + `reportServerError()` dedupe pre-shell shell errors across the render and server hooks; and `server.bun.ts:96–100` uses the same deduping reporter. Anchors below re-pinned to the current tree.

### Problem

The guide's failure contract has two reporting hooks and one decision point, but this app has replaced the sample resolver: HTTP failures become in-frame HTML rather than throws, so the browser `error` event only sees genuine runtime faults. Two other guide facts are easy to invert: a supplied `data-rmx-src` is always subject to the same-origin check regardless of target, and native constraint validation plus the native `submit` event run before Remix intercepts — which matters here because several admin forms set `novalidate`. Finally, a clientEntry keeps its setup state across a frame reload while `handle.props` refresh, so server-derived values cached in the factory closure silently freeze.

### Solution

**Failure and cancellation contract (guide §"Render the response as a stream", §"Handle failures and cancellation")**

- Server hook: `render()`'s `onError`. This app calls `render({ assets: assetServer, onError: reportRenderError })` (`app/middleware/root.ts:252–255`) — the same `console.error` output as upstream's default `(error) => console.error(error)` (`component` `dist/server/stream.js:178`), made explicit so the hook is visible at the call site. `reportRenderError()` (`app/utils/render-errors.ts`) also marks the Error object; `reportServerError()`/`handleServerError()` consumes that marker, so a pre-shell failure produces one report while the boundary still returns the 500 card. Since remix #11941 the no-op suppression keys on **object identity, not the `X-Remix-Frame` header**: the renderer keeps an `internalFrameRequests` `WeakSet` (`render-middleware` `dist/lib/render-ui.js:12`) and only its own `followFrameRedirects` subrequests are added to it (`:202`), so `onError` is replaced by a no-op only for those (`:66`). Net effect here: top-level document render failures and render failures of **browser-initiated** frame requests both reach `console.error` (browser frame render failures were silent before #11941); only internal frame-redirect subrequests remain silent by design, and the frame `fallback` stays the in-slot visibility mechanism. Since #12153 (guide ch. 14 §"Report streaming render failures") `render()` awaits the shell before returning, so a root or blocking-render failure **rejects** `router.fetch()` instead of only reaching `onError`; only middleware that runs before `render()` sees that rejection. The app's server boundary already turns it into a 500 (`server.ts` `serve()`'s `onError` → `reportServerError()` → `renderServerError()`), pinned by `app/utils/server-boundary.test.tsx` (2026-11-28; dedupe guard added 2026-12-21).
- Browser hook: the `error` event on the app returned by `run()`. `app/assets/entry.tsx:81–118` reports the original `event.error` with `console.error` (the fatal card only shows the message), disposes the app, fades the body, and renders the fatal card (`app/assets/error-card.browser.tsx`); the `unhandledrejection` listener shares that path. `fadeOutBody()` swallows a canceled WAAPI fade and still clears the body, so the fallback cannot be blocked by a rejected `animation.finished` (audit 2026-11-28). This fires for genuine runtime faults, not for HTTP failures.
- The client runtime depends on the document-only asset entry: `loadAssetEntry` skips frame requests only for `X-Remix-Frame === 'true'`, and a failed `getScriptEntry` fails an HTML document loudly (thrown, so the server answers 500) while non-document responses are reported through the request logger and still served (`app/middleware/asset-entry.ts`). A document without the import map has no client runtime, so neither hydration nor the frame navigation listener starts; `app/middleware/asset-entry.test.ts` covers the document/frame split, the strict header check, the logged non-document failure, and the HTML failure.
- The resolver decides the non-success outcome (`app/assets/frame-response.browser.tsx`): a cross-origin src is never fetched and becomes a document navigation (`:141–145`); a 401 becomes the full-page login redirect (`:91–93`), whose matching 401 fragment is produced by `requireAuth` for sub-frame requests (`app/middleware/auth.ts:102–123`); a 4xx body is returned as frame content only when it is HTML, so a validation re-render or not-found page shows in the slot (`:101–123`); a 5xx becomes a bounded `ErrorCard` fragment and is reported with `console.error` (`:218–221`, `:247–252`); every non-`render` outcome first cancels the discarded response body (`:190–197`) so a 401/5xx/non-HTML/redirect response does not leak its stream. Unlike upstream's default resolver (`runtime/run.ts:170` throws for `status >= 500` or any `status >= 300` without a `text/html` content type; `dist/runtime/run.js:56`), the app keeps HTTP failures in-slot: a response with a declared non-HTML `Content-Type` is **not** reconciled as HTML, covering non-HTML 4xx (JSON/plain text — e.g. a frame pointed at an API) and non-HTML 2xx (a download or API endpoint). The resolver shows the bounded recovery card and logs `[frame] <status> <path> returned a non-HTML body` (`nonHtmlFrameError`, `:254–260`) or `[frame] <status> <path> failed; showing the reload card` (`reportRecoveryCard`, `:247–252`) for a 5xx; a 2xx without a `Content-Type` is still returned for header-less hand-built fragments. The guide's default would report it through the browser `error` event, but this app's error event is a fatal-page policy, so the in-slot card is the deliberate deviation; the console report keeps the failure visible without disposing the page. Only network/stream faults reject to the runtime `error` event — unlike the guide's sample resolver (§"Resolve frames in the browser"), which throws on any `!response.ok`; do not copy that sample verbatim into this app.
- A deferred frame that fails after its fallback chunk was sent cannot be replaced by an error response (guide §"Handle failures and cancellation"). Upstream catches the pending-frame rejection, reports it through `onError`, and leaves the already-streamed fallback in place (`component` `dist/server/stream.js:1954–1984`). The app's deferred fallbacks are a client entry, `FrameFallback` (`app/ui/frame-fallback.browser.tsx`): it renders the loading label immediately (plus a `<noscript>` hint), and after 10s (per-call overridable) offers „Erneut laden“, which reloads the named frame (`handle.frames.get(name)`), else the containing frame, else the page. It is used by the shell streaming opt-out (`app/ui/frame-shell.tsx`), the dashboard stats/activity frames (`app/ui/admin-page.tsx`), the dashboard's nested per-activity user-detail frames (`app/ui/admin-fragments/recent-activity-fragment.tsx`), the chatlog detail pane (`app/ui/admin-chatlog-page.tsx`), the appointment-types pane (`app/ui/appointment-page.tsx`), and the agent-events panel (`app/ui/agent-events-page.tsx`). The support-agent panel (`app/ui/support-agent-page.tsx`) is the one exception: its fallback is the real empty state (`SupportAgentEmptyState`) because the pane stays hidden until a preview navigation, so a retry control inside it would never be visible. Keep other new deferred fallbacks on `FrameFallback` instead of a static div.
- `request.signal` propagates from the outer request into frame work: the renderer passes it to `renderToStream` and the internal frame fetch (`stream.js` `renderToStream` signal plumbing at `:177`/`:185`; `render-ui.js:163`/`:200` and its `context.router.fetch`), this app's in-frame redirect follow forwards the outer signal to its re-fetch (`app/middleware/frame-redirect.ts:94–98`), and the browser resolver forwards `options.signal` to `fetch` via `frameRequestManager.fetch` (`app/assets/frame-request-manager.browser.ts:139–142`, combined at `:88`). Server frame work that makes its own outgoing HTTP call must do the same: the service-backed client route (`app/actions/client/service-controller.tsx` → `app/data/clients-service.ts`) combines `context.request.signal` with its 5s timeout through `AbortSignal.any`, lets the abort reason propagate instead of turning it into a 502 form error, and is pinned by `app/data/clients-service.test.ts` plus the controller's "forwards a request abort to the upstream service call" test. The Bun entrypoint suppresses logging for an error that is exactly the abort reason (`server.bun.ts:96–100`); the Node boundary (`serve()` + `handleServerError`) drops it before `onError`, pinned by `app/utils/server-boundary.test.tsx`.

**In-frame PRG for frame-targeted forms (guide §"Navigate a frame with a form")**

The guide asks an action to return the target frame's HTML when it receives a frame request, and to keep its ordinary document response/redirect only for unenhanced submissions. `frameRedirects()` (`app/middleware/frame-redirect.ts`) follows a same-origin redirect in-frame for six targets — admin-content, lists-content, agent-events-panel, support-agent-panel, settings-panel, appointments-new-content — provided the destination stays inside the request's top-level URL section. The section guard is what keeps settings' delete-account redirect to `/auth/login` a real document navigation; any remaining cross-section redirect is handled by the client resolver's `response.redirected && options?.target` bail (`app/assets/frame-response.browser.tsx:87–89`). The follow re-enters the router as a GET with the frame headers and stamps `X-Remix-Redirect-To` so the client reconciles a nested frame's `src`.

Two ordering rules the follow depends on:

- `frameRedirects()` must run **outside** `session()` (`app/middleware/root.ts`). The session middleware only persists a flash when the outer response unwinds; inside it, the follow re-reads the pre-redirect session and silently drops every in-frame PRG flash. The in-memory store does not hide this (`createMemorySessionStorage` snapshots `session.data`); tests that only inspect the saved flash did. The reorder also puts the follow after the redirect's session save, so it must inherit the redirect's `Set-Cookie` (rotation) and re-emit it — both handled in `app/middleware/frame-redirect.ts`.
- The destination fragment must render the flash itself (`FlashBanner`, `app/ui/flash-banner.tsx`), because the document `Layout` is not part of a fragment. Settings (`SettingsView`'s isFrame branch) and appointments-new (`renderAppointmentsNewPage`'s frame branch) do; the sidebar/verwaltung shells already did and now share the same component.

Verification: `app/actions/settings/controller.test.ts` asserts the page-size POST follows in-frame (200, `X-Remix-Redirect-To`, flash visible, display tab active); `app/actions/appointments-new/controller.test.ts` asserts the flash renders in the fragment and is consumed by the next request; `app/frame-targets.test.ts` asserts every named frame target answers a fragment with no `<html>` shell; `app/assets/frame-response.test.browser.ts` covers the 4xx/5xx/non-HTML policies and the 5xx `[frame]` report.

**Download endpoints must not redirect a framed request to the same URL.** A PDF/binary route that answers `X-Remix-Frame: true` with a redirect to its own URL loops: fetch follows the redirect and re-sends the header until the browser aborts, which rejects to the fatal `error` card. Use the one-shot `frameDownload=1` marker the other downloads already use and answer the marked request with a page (`app/actions/verwaltung/pdf/controller.tsx`, `users-pdf/controller.tsx`; `users-export` is the reference implementation). Native links use `data-rmx-document`, so this is a guard for a framed direct hit, not the normal path. `app/actions/verwaltung/pdf-frame-guard.test.ts` pins both routes.

**Security: returned frame HTML is not sanitized (guide §"Resolve frames in the browser")**

Remix reconciles returned frame HTML into the current document without sanitizing it, and same-origin user-generated HTML is not implicitly safe. This app re-implements the same-origin restriction rather than trusting the runtime: `isSameOriginFrameSource` (`app/assets/frame-response.browser.tsx:42–44`) compares against `window.location.origin` and falls back to a document navigation otherwise, and the redirect-follow middleware refuses a cross-origin `Location` (`app/middleware/frame-redirect.ts:59`). Frame HTML can select client-entry modules and contribute import maps, styles, and nested frames, so a route that echoes unescaped user input must be escaped/sanitized before it is pointed at; the CSP installed by `app/middleware/security-headers.ts` does not sanitize frame HTML.

**`renderToString()` for a complete HTML value (guide §"Render the response as a stream")**

`renderToString()` is exported from `remix/component/server`; it drains `renderToStream` to a string and rethrows through `onError` instead of reporting (`component` `dist/server/stream.js:2023`). It accepts no frame options, so any `<Frame>` in the tree reaches `defaultResolveFrame` and throws `No resolveFrame provided` (`stream.js:336`). Use it only for frame-free complete HTML — an email preview or an embedded fragment — never for normal page/fragment responses, which stream through `context.render` here. There is no production `renderToString` call in `app/` today — the only uses are frame-free SSR tests (`app/actions/lists/public/lists-search.test.tsx:15`, `app/actions/lists/public/lists-toolbar-ssr.test.tsx`, `app/actions/ui/admin-offering-configs-page.test.tsx`, `app/ui/appointments-new-step2-ssr.test.tsx`); frame fragments use `context.render(..., fragmentResponseInit())` (`app/utils/fragment-response.ts`).

**`renderWith()` for a different renderer or response type (guide §"Render the response as a stream")**

`remix/middleware/render` exports `renderWith` alongside `render`; `renderWith(createRenderer)` installs a per-request `context.render` (`render-middleware` `dist/lib/render.js:13`). This app uses the standard `render()` (`app/middleware/root.ts:252–255`) and emits non-HTML through its own `json()` middleware (`app/middleware/json-render.ts`, wired at `root.ts:242`), so it has no `renderWith` call site. Reach for `renderWith` only when a route family needs a genuinely different renderer, not to emit JSON.

**`data-rmx-src` must be a valid same-origin URL regardless of target (guide §"Target a frame from a link")**

`data-rmx-target` chooses a mounted named frame; `data-rmx-src` only chooses the request used to fill it. A supplied src must be a valid same-origin URL whatever the target — an invalid or cross-origin value disables interception and the browser performs the ordinary document navigation to `href`. With no target, `href` is used as the top frame's source so the frame stays in sync with the address bar. The app's only producer is `app/ui/nav-link.tsx:36–37`, which emits both attributes from relative route hrefs and does no origin check — the runtime is the sole guard. (For POST forms `data-rmx-src` does not substitute for `frame.src`; see the vendor constraints in `references/remix3-frame-cliententry/frame-navigation.md`.) No current route passes `frameSrc`, so the `data-rmx-src` path is exercised only by the runtime's own tests.

**Native validation and `submit` run before interception (guide §"Navigate a frame with a form")**

A frame-targeted form is a normal document form until the runtime intercepts it: native constraint validation and the form's native `submit` event run first, so any `submit` listener the app registers fires before Remix's interception. That includes delegated listeners (the former `settings-enhance.browser.tsx` was deleted; the current capture-phase example is `app/ui/message-compose.browser.tsx:200–215`) and per-form ones under `app/assets/streams/public/`. This is event/validation ordering, not click or pointer pre-emption. Several admin CRUD forms disable constraint validation with `novalidate` (`admin-users-page.tsx`, `admin-lists-page.tsx`, `admin-resources-page.tsx`, `admin-offering-configs-page.tsx`, `admin-appointments-form.tsx`, `admin-offerings-create-page.tsx`, `admin-offerings-edit-page.tsx`, `appointments-new-step2.tsx`), so their `required` markers never gate a submission — the controller's own validation is first. **Trap when adding `required`/`minLength` to a panel that lacks `novalidate`:** native constraint validation then intercepts the submit with a browser-locale bubble, so the controller's localized `refine()` message (e.g. `Name muss mindestens 4 Zeichen lang sein`) never renders and `FormErrorFocus` never runs. `router.fetch` server tests bypass native validation and pass regardless — only a real-browser e2e that submits a too-short value and asserts the German inline text catches it (`app/actions/verwaltung/resources-ux.test.e2e.ts`). Keep `novalidate` on every server-validated CRUD panel.

**Client entries keep setup state and receive fresh server props after reload (guide §"Name and reload frames")**

On a frame reload the clientEntry factory closure is preserved (setup state survives) while the rendered output is rebuilt from the route's current HTML, and `handle.props` holds the fresh server props; fragments are also marked `no-store` (`app/utils/fragment-response.ts`), so a reload is a fresh request. Read changing server values from `handle.props` inside the render function — `app/ui/frame-fallback.browser.tsx:88` reads `handle.props.label` there for exactly this reason. Do not snapshot them into factory-scope `let`s. Passing fresh props to a vendor component that treats its prop as initial state is not enough: `@remix-run/ui/autocomplete`'s `defaultValue` is read once per instance, so a provider inside a frame must stay controlled and resync when the server prop changes (`FilterAutocomplete`, `AppointmentTitleAutocomplete`; see `frame-layout-and-testing.md` § autocomplete, fixed in the 2026-12-15 §06 audit). `app/ui/connection-indicator.browser.tsx` used to do that (`let props = handle.props`); it now keeps only the EventSource URL (the connection is opened once per entry) and reads `reloadMode`/`skipReloadParams` from `handle.props` inside the `invalidate` handler, so a refreshed render can change the reload policy. For data that must be re-fetched when the frame's URL changes, use the `reloadComplete` / `handle.frame.src` path in `references/remix3-frame-cliententry/cliententry-lifecycle.md`. `handle.frames.get(name)` still returns `undefined` for an unmounted frame (guide §"Name and reload frames"). A mutation that only changes a framed region should reload the frame, not the document: the appointment grid helpers take a reload callback wired to the content frame (`app/ui/appointment-grid-lib.ts`, `app/ui/appointment-grid.browser.tsx`) and the appointment page's SSE indicator uses the default frame mode (`app/ui/appointment-page.tsx`), so client state and scroll survive.

### When to Use

- Deciding whether a non-2xx frame response should render in the slot, keep a login redirect, or reject to the app `error` event — or wondering why an internal frame-redirect subrequest failure produced no log.
- Reviewing whether returned frame HTML is safe, especially when the frame src or a `data-rmx-src` could be influenced by user input or cross-origin.
- Needing a complete HTML string (email preview or embedded fragment) and reaching for `renderToString`, or considering `renderWith` for a non-standard renderer.
- A `data-rmx-src`/`data-rmx-target` link or a frame form is not intercepted (invalid/cross-origin src, or native validation/submit ordering).
- A clientEntry shows stale server-derived values after a frame reload because props were cached in the factory closure.
- A frame-targeted form save unexpectedly reloads the whole document: check the target is in `IN_FRAME_REDIRECT_TARGETS`, that the redirect stays inside the same URL section, and that the destination fragment renders the flash.

### Reference

| Guide section | Covered here |
| --- | --- |
| Stream a fallback first | fallback is loading UI, not an error boundary; deferred failure keeps it |
| Render the response as a stream | `onError`, `renderWith`, `renderToString`; signal threading |
| Resolve frames in the browser | app resolver choices; same-origin/security rule |
| Name and reload frames | setup state vs fresh `handle.props` after reload |
| Navigate a frame with a form | native validation/submit precede interception; `novalidate` forms; non-admin frame targets PRG via a document navigation |
| Target a frame from a link | `data-rmx-src` same-origin rule regardless of target |
| Handle failures and cancellation | two hooks, resolver choice, deferred failure, `request.signal` |

---

## form action must be a valid GET inside `<Frame>`

**Extracted:** 2026-08-25

**Re-validated:** 2026-12-15 — `app/route-contract.test.ts` still enforces the
same-path GET twin rule; the new `admin.clientsService` collection follows it
(`show` renders the grid/edit panel for the PUT/DELETE action path,
`toggleStatusResolve` renders the grid, and the controller test pins the
`admin-content` fragment + action-path GET). The 2026-11-29 pass re-checked the
resolver inventory and fixed four missing `verwaltung.offerings` twins.

### Problem

A form lives inside a `<Frame>` and posts to a **method-only** param route:

```tsx
<RestfulForm method="PUT" action={routes.admin.widgets.update.href({ id: row.id })} data-rmx-target="admin-content">
```

When the frame runtime handles this form submission, it reuses the form's **action path** as the frame's address. From `@remix-run/component` `navigation.ts` `getSourceElementNavigation`:

```ts
state = {
  target: form.getAttribute('data-rmx-target') ?? undefined,
  src: form.getAttribute('data-rmx-src') ?? event.destination.url, // ← falls back to the ACTION url
  ...
}
```

So the frame address becomes `/widgets/12`. With `update: put('/:id')` and **no** `get('/:id')`, a GET of that address — on reload, on the SSE `invalidate` reload, or as the frame settles — returns **404**. Symptom: the update returns 300/302 and the data IS saved, but the frame then lands on `GET /resource/:id → 404` (you'll see `Not Found: /resource/12` from the router), and `window.location.assign(response.url)` races with the action-path address.

The remix README states the intended contract: **form action == frame src** — so the action URL must also resolve as a GET.

**Trap — do NOT "fix" it with `data-rmx-src`.** `reloadFrameForNavigation` fetches `frame.src` carrying the submission *method* and body, so `data-rmx-src` must itself handle the POST/PUT. Pointing `data-rmx-src` at the index (`?editing=N`) makes the runtime PUT to the index → 404. The action path must stay the action path; you must make it a valid GET instead.

### Solution

Add a `get('/:id')` route that renders the same edit page as `?editing=N`, and a controller `show` action that loads the row and renders in edit mode:

```ts
// app/routes.ts
appointments: route('appointments', {
  index: get('/'),
  show: get('/:id'),
  create: post('/'),
  update: put('/:id'),
  destroy: del('/:id'),
  events: get('/events'),
})
```

```ts
// app/actions/.../controller.tsx — createController actions
async show(context) {
  let id = context.params.id
  let editRow = id ? (await fetchAppointmentEditRow(context.db, id)) ?? null : null
  if (!editRow) {
    return renderAppointmentsPage(context, await loadPageData(context, { error: 'Eintrag nicht gefunden.' }), { status: 404 })
  }
  return renderAppointmentsPage(context, await loadPageData(context, { editRow }))
}
```

For resource-helper routes, enable the generated `show` route instead of excluding it:

```ts
resources: resources('resources', { exclude: ['new', 'edit'] })   // was ['new','show','edit']
```

Static sibling routes are unaffected: a static `/events` still wins over `/:id` (route-pattern matcher prioritizes static segments), so `GET /resource/events` keeps hitting the SSE handler.

### Variant — standalone pages crash instead of 404 (validated 2026-08-30)

The same missing-GET contract applies to **standalone (non-Frame) pages**, where the top frame *is* the document — but the failure is a hard crash, not a 404 page. Case: `/webhook-requests` resend form (`POST /webhook-requests/:id/resend`, 303 PRG) crashed Firefox with `Node.insertBefore: Cannot insert a Text as a child of a Document` (Chromium: silent 404 + URL stuck on the action path).

Chain (stack-verified):

1. Post-#11668 the runtime intercepts the form submission and commits `topFrame.src` = the **POST action path** before the response arrives (the precommit handler `controller.redirect(event.destination.url, {history:'replace'})` also puts the action path in the address bar).
2. The action handler broadcasts SSE `invalidate` **before** returning the 303, so `ConnectionIndicator` fires `window.location.reload()` while the POST navigation is still in flight.
3. The runtime intercepts that reload and re-fetches `topFrame.src` = the action path → `GET /webhook-requests/:id/resend` → **404** (POST-only route).
4. `resolveFrameResponse` returns any status < 500 as renderable, so the runtime diff-renders the 404 body as a **fragment** into the document container (`renderFrameStream` finds no `rmx:flush` marker → fragment path) → `diffNodes` inserts a Text node into `#document` → `HierarchyRequestError` → fatal error card.

Fix is the same contract — the action path must resolve as a GET. Two resolver shapes, both validated:

- **Render in place** (`GET /webhook-requests/:id` → renders the grid with the edit panel, mirroring `?editing=<id>`; unknown/invalid id → 303 to the grid). Used for the PUT commit path.
- **PRG to the grid** (`GET /webhook-requests/:id/resend` → 303 to the grid URL preserving the grid-state query). This one also cleans up the committed action-path URL: the client `fetch` follows the 303, `unwrapFrameResolution` sets `redirectedTo = response.url`, and the reload path runs `frame.src = redirectedTo` + `navigation.navigate(redirectedTo, {history:'replace'})`. After the fix both Firefox and Chromium land on `/webhook-requests?offset=…&sort=…` with zero page errors.

Full-suite note: adding the GET resolver to a `system`-style route map means new `system.webhookRequest*` entries in `app/routes.ts` + `router.get(...)` wiring; static siblings (`/events`, `/create`) still outrank `/:id`.

### When to Use

- After a frame-targeted create/update/DELETE form, the frame lands on `GET /resource/:id → 404` (or you see the router's generic `Not Found: /resource/12`).
- A `put('/:id')` / `del('/:id')` admin form inside `<Frame>` where `?editing=N` works but `/<id>` does not.
- Adding a new CRUD collection to this frame admin: give each `/:id` an edit-render GET so the frame action path resolves.
- Do NOT use when you can keep `frame.src == form action` by making the action itself the frame src (then both GET and POST already resolve).

### Resolver shapes found in this app (re-checked 2026-12-15)

The contract is the same for every frame-targeted write; the shape can vary:

- **Render in place** — `verwaltung.appointments.show` (`GET /:id` renders the edit panel), the chatlog/messages/uploads `*Resolve` routes (render the grid/list), `admin.toggleDisabledResolve` and `admin.clientsService.toggleStatusResolve` (render the grid), and `admin.clientsService.show` (renders the grid/edit panel for the PUT/DELETE action path).
- **Redirect to the canonical page** — `admin.users.show` and `admin.lists.show` (`GET /admin/{users,lists}/:id`) and `lists.copyResolve`/`destroyResolve` (`GET /lists/:id/{copy,delete}`) return `303` to the grid/edit-panel URL. A reload only needs the stale path to land somewhere valid; the extra hop is cheaper than duplicating the index's data loading. The delete and update forms share `/admin/:collection/:id`, so the panel must tolerate a missing row after a delete.
- **One-shot marker for a download** — a framed request to a PDF/binary endpoint must not redirect to the *same* URL while still carrying `X-Remix-Frame` (fetch re-sends it and loops). Add `?frameDownload=1` on the first pass and answer the marked request with a page; see `verwaltung/{pdf,users-pdf}/controller.tsx` (`verwaltung/users-export` uses the same marker).

### Enforced by a fitness test (2026-11-29)

`app/route-contract.test.ts` now enforces this contract statically: every unsafe
route leaf needs a same-path GET twin or an entry in its transport-classified
exemption table (see `references/remix3-testing/testing-methodology.md`).
Run it before hand-auditing a new collection. The 2026-11-29 pass found
`verwaltung.offerings` missing four twins — `PUT`/`DELETE /:id` and
`POST /config` + `POST /week` — because the grid's row and panel forms all carry
`data-rmx-target={getSelfFrameTarget()}`. Fixed with `show` (→ `?editing=<id>`),
`configResolve`, and `weekResolve`; their handlers call the shared
`renderOfferingsIndex(context)` rather than repeating the index parsing.

---

## Server-rendered view switching inside a `<Frame>`

**Extracted:** 2026-10-04

**Context:** Replacing a page-wide tab `clientEntry` (four `hidden` panels +
`aria-selected` + hash deep-linking) with URL-addressable, frame-swapped sections.
Applied to `/settings`: the former `app/ui/settings-enhance.browser.tsx` (283 lines) and
its 376-line test were deleted, and `app/actions/settings/controller.tsx` gained the frame
branch. The controller's server-rendered `SettingsTabs` remains the reference implementation.

### Problem

A page renders mutually exclusive sections (tabs/steps) and a `clientEntry` toggles
them. The client version carries a lot of code — `hidden` handling, hash ↔ server
reconciliation, roving tabindex, focus-banner ordering, `media (scripting: none)`.
If each section is server-renderable and URL-addressable, the whole thing can be a
blocking `<Frame>` plus `data-rmx-target` links, with no page `clientEntry`.

The obvious attempt fails non-obviously: **a frame's content is fetched by a separate
GET that never sees the POST action's state.** A validation error or success message
passed to the POST render is dropped, because the POST response's `<Frame src>`
resolves its own `index` action.

### Solution

#### 1. Active view in the URL — query, not hash

Since remix #11940 a hash-only change does not reload a frame, so `#tab` cannot
drive one. Use `?tab=`/`?step=` and validate server-side.

#### 2. Blocking `<Frame>` (no `fallback`)

`@tsx
<Frame name={frames.settingsPanel} src=`${{routes.settings.index.href()}?tab=${{activeTab}`} />
`@

No `fallback` means the server waits and serializes the section into the initial
HTML, so first paint and no-JS both show the active section.

#### 3. Branch on `X-Remix-Target` — three render shapes

`@tsx
function SettingsView(handle: Handle<SettingsViewProps>) {
  return () => {
    let { isFrame, inline, ...props } = handle.props
    if (isFrame) return <SettingsTabs {...props} />       // frame GET → fragment only
    if (inline) {                                         // full-document POST
      return (
        <Layout title="Einstellungen">
          <PageSection title="Einstellungen" titleHidden description="…">
            <SettingsTabs {...props} />
            <PasswordToggle />
            <ConfirmDelete />
          </PageSection>
        </Layout>
      )
    }
    return <SettingsPage {...props} />                    // full GET → shell + Frame
  }
}
`@

- frame GET → fragment only, **no** `Layout` and **no** nested `<Frame>` (omitting
  this re-renders the shell inside the frame: the double-load/nesting failure);
- full GET → shell + `<Frame>`;
- full-document POST → section **inline**.

Set `isFrame` once per action from
`context.request.headers.get('X-Remix-Target')`; pass `inline` only on the POST
action's render sites.

#### 4. Links and forms

`@tsx
<a href=`${{routes.settings.index.href()}?tab=${{tab.id}`}
   aria-current={active ? 'page' : undefined}
   data-rmx-target={frames.settingsPanel}>…</a>

<form action={routes.settings.action.href()} method="POST"
      data-rmx-target={frames.settingsPanel}>…</form>
`@

#### 5. The trap: full-document POST must render inline

The POST action's `<Frame src="/settings?tab=password">` resolves a fresh
`GET /settings?tab=password` through `index`, which never got
`passwordError`/`passwordSuccess`/`deleteError`. Symptom: `POST /settings`
(no `X-Remix-Target`) returns 200 but the banner is absent; tests fail
(`should show success message`), and no-JS users lose validation entirely. Fix =
the `inline` branch. With the runtime the form targets the frame and the action's
`SettingsTabs` fragment carries the state; without it the inline branch does.

#### 6. What the deleted clientEntry did, and what replaces it

| Client responsibility | Replacement |
| --- | --- |
| Tab show/hide + URL | server `?tab=` + blocking frame + `data-rmx-target` |
| Live complexity / match | **server** validation + per-field errors; a static rules list is guidance — use neutral bullets (`•`), not `○` |
| Password eye toggles | inline `PasswordToggle` script (document-level, survives frame swaps) |
| Submit-busy / banner focus | dropped; `role="alert"` still announces |
| Delete confirmation | `ConfirmDelete` clientEntry remains (or rely on `required`) |

Server validation is authoritative; only *pre-submit* live feedback is lost.

#### 7. Accessibility

Without the keyboard JS you cannot implement the APG tabs pattern (roving
`tabindex`, Arrow/Home/End). Prefer `<nav>` + `aria-current="page"` over
`role="tab"`. See `remix3-client-entries` → `references/remix3-client-entries/client-entry-authoring.md` for the
clientEntry version this replaces.

### Profitability — a conversion only *reduces* code if it deletes a `clientEntry`

**Context:** `/appointments/new`, 2026-10-04. A follow-up framed the
period/status/sort/pagination controls, then the create/delete panel + wizard.
Net result: production **+95**, tests **+430**, client **+14** (`AppointmentsNewStep2Live`
hardening), and **no** `.browser.*`/`clientEntry` file deleted.

Cause: the controls were already server-rendered `<a href>`/`<form>` elements —
there was no URL-building/toggling JS left to delete. The pattern's cost
(`data-rmx-target` attributes, `isFrame`/`inline` render branches, tests) has
nothing to offset it.

**Rule before starting:** the reduction in this pattern is the deleted
`clientEntry` (the settings case removed 283 production + 376 test lines). If the
candidate is already a server link/form, the conversion is **capability, not
reduction** — it removes full-document navigations, it does not shrink code.

1. Check whether a `clientEntry`/`.browser.*` file will actually be deleted. No
   deletion ⇒ expect a net LOC increase; say so before starting.
2. Estimate: added `data-rmx-target` attributes + controller `isFrame`/`inline`
   branches + server/browser/e2e tests **vs** the deleted client entry + its tests.
3. Genuine client code (live filter, pre-submit feedback, scroll lock/reveal) stays:
   converting it adds server code *and* keeps the enhancement, so it is never a reduction.
4. For a smaller client bundle, the real levers are deleting the enhancement
   (server-rendered confirm may already cover its value) or making the filter a
   server GET form — not wrapping an already-server page in a frame.

**Report wording:** distinguish "moved view state into the URL + Frame" from
"reduced client-side code". They are not the same claim.

### When to Use

- Two or more mutually exclusive sections, each server-renderable and
  URL-addressable, currently toggled by a `clientEntry` over `hidden` panels.
- You want tabs/steps to survive no-JS and add no page `clientEntry`.
- A frame-swapped section's POST validation/success message "disappears".

Do **not** use for transient DOM (expand/collapse), drag/drop, autosave editors,
streaming, dropdowns/modals that do not change the URL, or latency-free switches.

### Verification

- Fragment: `router.fetch(url, { headers: { 'X-Remix-Target': frames.x } })` returns
  the section with no document shell (`!html.includes('<html')`).
- Full GET: tab links with `aria-current` on exactly the active one; only the active
  panel.
- Full-document POST (no frame header): contains the error/success message.
- Switching/keyboard need a browser check; server tests only see HTML.

### Validated

- 2026-10-04 in `/home/lucky/remix3test`: `/settings` frame tabs, 19 server tests
  green, full suite 2136 tests / 0 fail. The trap appeared as 7 failing tests
  (`should show success message`) and was fixed by the `inline` branch.

### Frame editor: persist an unsaved "create new" draft

#### Problem
A brand-new record in a Remix 3 frame editor has no id, so the common
"flush on unload" trick cannot work:

- `flushWithKeepalive` (the `beforeunload`/`reloadStart` best-effort handler using
  `fetch(..., { keepalive: true })`) bails out immediately when there's no id —
  there is nothing to PUT to (`lists-client.tsx:1782: if (loadedListId === null) return`,
  re-checked 2026-12-15).
- Relying on `beforeunload`'s confirm dialog to stop navigation is unreliable for
  Remix 3 `<Frame>` navigations: clicking a `NavLink target={frameTarget}`
  navigates the inner frame, and browsers generally suppress the "leave site?"
  dialog for sub-frame navigations.

Net effect: the user types a half-finished new list, clicks another list in the
sidebar, and the content is lost with no warning.

#### Solution
Persist a session-scoped draft in `sessionStorage` as the user types, and restore
it the next time the editor renders the "create new" (no initial-state) branch.
The draft lives only for the tab session and is cleared the moment the record is
saved (an id exists) or the user explicitly discards it.

In practice (`lists-client.tsx`):
- Keep one `DRAFT_KEY`. On every mutation of the new record, write
  `sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ ...fields }))` — but only
  while there is no id yet, so it never touches the saved-record path.
- Call the save-draft helper from the same `setDirty`-style dirty tracker, and
  run it **before** the dirty early-return, so reverting the draft back to clean
  clears the stored draft instead of leaving it stale.
- In the reload/restore handler, the "no initial state: start new" branch should
  first check `loadDraft()`; if a draft exists, hydrate from it, mark it dirty,
  and show a "restored draft" banner with a discard button.
- Clear the draft when the save succeeds (new id assigned) or via the discard
  button (`clearDraft()`).

```ts
const DRAFT_KEY = 'lists:draft:new'

let loadDraft = (): ListInitialState | null => {
  if (typeof sessionStorage === 'undefined') return null
  try {
    let raw = sessionStorage.getItem(DRAFT_KEY)
    if (!raw) return null
    let data = JSON.parse(raw)
    if (data && typeof data === 'object') {
      return { id: 0, title: data.title, description: data.description,
               items: Array.isArray(data.items) ? data.items : [], updated_at: 0 }
    }
  } catch { /* ignore corrupt draft */ }
  return null
}
let clearDraft = () => {
  if (typeof sessionStorage === 'undefined') return
  try { sessionStorage.removeItem(DRAFT_KEY) } catch {}
  draftRestored = false
}
let saveDraft = () => {
  if (loadedListId !== null) return        // only the "create new" path
  if (typeof sessionStorage === 'undefined') return
  if (!isDirty()) { clearDraft(); return } // revert to clean clears the draft
  try { sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ title, description, items })) } catch {}
}
let setDirty = () => {
  saveDraft()                              // run before the dirty early-return
  if (!isDirty()) return
  // ... status pill + scheduleAutosave
}
```

#### When to Use
- A Remix 3 `clientEntry` editor has both a "create new" (no id) and an
  "edit existing" (has id) mode, and the save mechanism is id-based
  (PUT /:id), so it can't run without an id.
- You are tempted to use a `beforeunload` confirm or a `keepalive` fetch to guard
  unsaved new content.
- Navigating away within a `<Frame target=...>` would otherwise discard the draft.

#### Notes
- Guard every `sessionStorage` access with `typeof sessionStorage === 'undefined'`
  and wrap in try/catch — storage can be unavailable or in private mode.
- `sessionStorage` is per-tab, so drafts don't leak across tabs; use
  `localStorage` only if you want cross-tab persistence (the wrong default for a
  draft).
- Validate the parsed value defensively (guard against a corrupt/`{}` value).

---

## Deferring Frames Until They Are Visible (Lazy Frames)

### What This Covers

Read this when a Remix 3 page resolves frames for content the user cannot see yet — rows inside collapsed `<details>`, sections below the fold, a pane hidden until a selection exists — or when asked to make frames load lazily. The default remains the runtime's built-in `Frame loading="lazy"` (since #12229). On 2026-12-08 a scoped app-owned `LazyFrame` client entry was reintroduced from `~/remix/demos/lazy-frames` for the recent-activity fan-out (many frames nested inside collapsed disclosures); it is not a general replacement for the built-in.

### Which Frames Are Deferred (verified, pin `9ab112e2`)

Built-in lazy frames server-render only their fallback and frame metadata; `run()` resolves them when the fallback nears the viewport. The loaded content stays mounted, so scrolling back or reopening a disclosure never refetches.

General rule before adding one: a frame may be deferred only when nothing needs its content before it is on screen. Keep it eager if it is a navigation/form target, if an entry or SSE stream addresses it and expects initial content, if its first paint is the no-JS UI, or if it is a blocking frame with no fallback.

Since #12374 (source `8c0f8106`) the component README states the no-JS contract explicitly: with `renderToStream()`, a non-blocking frame's resolved HTML arrives in a `<template>` and the browser runtime swaps it in, so the fallback stays visible when JavaScript cannot run; render content that must appear without scripts directly in the page or in a blocking frame. **Audit 2026-12-15 at pin `8c0f8106`:** every app non-blocking frame either renders a `FrameFallback`/noscript placeholder (admin dashboard stats/recent-activity cards, chatlog detail pane, appointment-types sidebar panel, agent-events pipeline panel, recent-activity user-detail placeholders), is a hidden preview pane whose interactive content is JS-only (support-agent preview), or has a server-rendered static fallback (support-agent empty state); all essential no-JS content stays direct or in a blocking frame (`FrameShell` defaults `blocking = true`). No app frame required a change.

Verified adoption points:

- **`/admin` section cards** (`app/ui/admin-page.tsx`): `admin-stats` and `admin-recent-activity` sit below the admin page scroller's fold at 1280×720. A fresh render ships reserved-height (15.5rem) `FrameFallback` slots; scrolling `System & Aktivität` into view requests each fragment exactly once, and further scrolling requests nothing more. `app/actions/admin/fragments/lazy-frames.test.e2e.ts` counts both routes — 0 before the scroll, 1 each afterwards. Trade-off: these two cards are JS-only; without JS they show the fallback's noscript copy.
- **`/admin` recent-activity user details** (`app/ui/admin-fragments/recent-activity-fragment.tsx`): one nested frame per activity inside a collapsed `<details>`, now mounted through the scoped `LazyFrame`. The collapsed disclosure ships only a `[data-lazy-frame]` placeholder — no Frame instance, no `FrameFallback` entry — and opening one mounts the Frame, requests exactly one user-detail fragment, and retains it on reopen. The activity list shares one observer across its rows. This was the first lazy adoption: every dashboard render used to resolve six of them — six `requireAuth`/`requireAdmin` passes, six `db.find(users, …)` session lookups, six renders — and inlined content hidden behind a collapsed disclosure.
- **`/admin/chatlog` detail pane** (`app/ui/admin-chatlog-page.tsx`): hidden (`display: none`) until a row is selected, so the empty `none` transcript is no longer resolved into every page render (nor fetched by the browser). Selecting a row still loads the transcript in place through `handle.frames.get(DETAIL_FRAME)`, the post-reload remembered selection is restored the same way, and a server-rendered `?detail=` document carries `data-chatlog-selected-id` so the entry keeps that pane open instead of collapsing it for empty sessionStorage. `app/actions/admin/chatlog/chatlog-detail-frame.test.e2e.ts` asserts one request per selection, a stable `/admin/chatlog` URL, a list that stays mounted, and the direct `?detail=` load; `app/actions/admin/admin-chatlog.test.ts` pins the server side (fallback shipped, no inlined transcript, no nested `<template>`).

Must stay eager:

- `agentEventsPanel` / `supportAgentPanel` — SSE streams and targeted navigation.
- settings panel, appointment content/appointments-new, and the `FrameShell` self-relay frames — blocking frames (no fallback) whose first paint and no-JS UI are the resolved content; the settings POST validation state also lives in that render.
- `appointTypes` sidebar frame (`app/ui/appointment-page.tsx`) — measured visible at 1280×720 and 1440×900 (content at y≈432; page scroller 61–699/879) and nothing addresses it by name. Re-measure before changing the target viewports.
- any blocking frame with no fallback, and any frame whose first-load UI depends on `reloadStart`/`reloadComplete` (initial lazy loads and viewport retries do not emit them).

### Proving a Named Frame Before Deferring It

`createFrame` registers `name` with the runtime's named-frame registry before `hydrateInitial()` can defer the load (`frame.ts:382` createFrame, `:462` `init.registry.register` in the installed `@remix-run/component`, source `9ab112e2`), so `handle.frames.get(name)` resolves while the frame is still pending. Two guards keep that honest:

- `app/ui/frame-fallback.test.browser.tsx` covers both fallback states. A hidden lazy frame makes zero requests and offers no retry (a deferred slot is not a stalled one); a visible lazy frame starts loading, shows the retry once it stays pending, and the click reloads the *named* frame (`/deferred`, not the containing `/`) before the response replaces the fallback.
- The chatlog e2e reloads the document with a remembered selection. `restoreSelection()` runs from the entry's `queueTask` before the lazy frame has loaded and still resolves the handle to reopen the transcript — the app-level check of the same ordering.

`FrameFallback`'s retry wait starts when the slot first intersects the viewport, not when it mounts. That is deliberately a one-shot visibility gate for the retry copy only; it is not a second lazy loader, and it must be removed if the frame runtime ever exposes "load started" to the fallback.

### Built-in `loading="lazy"` behavior (pin `9ab112e2`)

- Eager is the default. `loading="lazy"` requires a fallback that renders at least one DOM element; a text-only or empty fallback logs a warning and loads immediately (the runtime does not insert a placeholder).
- Lazy loading requires `run()` in the browser: without it the fallback stays and the frame never resolves. With `run()` but no `IntersectionObserver`, it loads immediately. Deferred frames do not delay `app.ready()` or ancestor navigation completion.
- The loading boundary extends one viewport in each direction and updates on resize; there is no custom `rootMargin`.
- Initial lazy viewport loads and viewport retries do **not** dispatch `reloadStart`/`reloadComplete`. Only explicit `frame.reload()`/`replace()`, targeted navigations, and ancestor reloads do.
- Ancestor reloads refresh loaded lazy frames in the background while keeping their content visible; changing `loading` to `'eager'` starts a deferred load immediately.
- An unresolved lazy load cancelled by navigation resumes viewport observation; the fallback stays mounted until replacement content starts rendering.

The built-in `loading="lazy"` stays the default for a handful of section cards and panes. The scoped `app/ui/lazy-frame.browser.tsx` exists only for the fan-out case where a list would otherwise mount a Frame **and** a `FrameFallback` entry per row before the user opens any of them: it renders its server `children` until the host intersects, then mounts the Frame and forwards `name`/`fallback`. **The vendor already pools observers** — `frame.ts` keeps one module-level `frameLoadPool` with a one-viewport `rootMargin` and re-creates it on resize — so pool sharing is not a reason to add this component. Its distinct value is deferring the Frame/fallback mount, a tighter custom `rootMargin` (320px default), and `pauseAnimationsWhenInactive`; it unobserves/disconnects on unmount. Do not use it for named section targets, blocking/no-JS content, or navigation/form targets — those stay on the built-in or eager path. Ported from `~/remix/demos/lazy-frames/app/ui/public/lazy-frame.tsx`.

**Testing a clientEntry IntersectionObserver.** `app/ui/lazy-frame.test.browser.tsx` replaces `window.IntersectionObserver` with a fake that records instances and observed nodes, renders the entry through `remix/component/test`, and calls the recorded callback inside `result.act(...)`. Assert no Frame/request before intersection, one instance per `rootMargin`, retention after `isIntersecting: false`, disconnect on `cleanup()`, and computed `animationPlayState` (`paused` → `running`) instead of searching generated CSS text. `exactOptionalPropertyTypes` rejects `name={undefined}` / `fallback={undefined}` on `<Frame>`; spread only defined props. `handle.update()` returns a promise, so `no-floating-promises` requires `void handle.update()` in the observer callbacks.

### Trap: `name` Is Load-Bearing For Auth Failure

`name` makes the frame request carry `X-Remix-Target`, which decides how an expired session fails:

- **with `name`**: `requireAuth` takes its sub-frame branch (`X-Remix-Frame: true` plus non-null `X-Remix-Target`) and returns a 401 fragment; `resolveFrameResponse` sees 401 and does a full-page login redirect.
- **without `name`**: the route 302s, `fetch` follows it, and `response.redirected && options?.target` is false — so the login **document** is returned as frame content and injected into the page.

Nothing else addresses these names, so `name` reads as removable. Comment it.

### Client-Entry Boundary

The built-in lazy fallback is server-rendered and never crosses a client-entry props boundary, so a `css()` mixin on it hydrates normally. The scoped `LazyFrame` is itself a client entry: its `children` and `fallback` are serialized client-entry props. Elements carrying `css()` mixins (including mix arrays) hydrate since #12125; do not pass `on`/`ref`/custom mixins or nest another client entry that cannot cross. The general clientEntry serialization rules live in `references/remix3-frame-cliententry/cliententry-lifecycle.md` constraint 5.

### Measuring Frame Fan-Out Server-Side

Prove the eager cost without a browser: fetch the fragment through the shared test router (`app/test-router.ts`) with an admin cookie and count what the server resolved — frame markers, the nested route's srcs, and inlined payload text. The server log shows the parent fragment request immediately followed by the nested ones. Expect several `user-detail/*` requests for one recent-activity request before the change, and none after.

That same fetch is the regression test: assert the fragment ships placeholders and none of the resolved payload. Assert on the payload the controller owns, not on frame-marker internals, or the guard passes vacuously when the runtime renames them.

### Verifying Browser Behavior

`app/actions/admin/fragments/lazy-frames.test.e2e.ts` covers both layers. It counts the `/admin/fragments/stats` and `/admin/fragments/recent-activity` requests: 0 while the dashboard is at the top of its scroller, 1 each after `System & Aktivität` is scrolled into view, and still 1 after scrolling to the bottom and back. It also counts user-detail requests per disclosure: 0 while collapsed (and no loaded content in the DOM), exactly 1 after opening, still 1 after closing and reopening — retention, because the loaded frame is not remounted.

The dashboard test waits for the notification bell's `/notifications/unread-count` response as a real shell-hydration signal (a fixed delay would let slow hydration make the zero-request assertion vacuous), then asserts the stats fallback's box starts below the scroller's clip. That geometry check is the premise: if a copy or font change brings the card into view, lazy loading is supposed to start and the test must be re-based.

Scroll the app's page scroller, not the window: `[data-page-scroller]` (`app/ui/layout.tsx`) is the overflow container, and it clips the observed fallback. A frame just below that scroller's fold therefore stays deferred even though its rect is within one viewport of the window; `element.scrollIntoView({ block: 'start' })` on the section heading moves the right container. Pin the viewport in the test (1280×720) so the section stays below the fold and the zero-request assertion is not project-default dependent.

`app/actions/admin/chatlog/chatlog-detail-frame.test.e2e.ts` drives a seeded chatlog through the test fixtures: it asserts no transcript request while the pane is closed, exactly one after a row click, a list that stays mounted, an unchanged `/admin/chatlog` URL, a remembered selection that reopens after a document reload, and a direct `?detail=` document that keeps its server-opened pane and loads exactly one transcript.

The built-in lazy-loading behavior itself is covered by the vendor `@remix-run/component` frame tests. The scoped `LazyFrame` has its own browser suite (`app/ui/lazy-frame.test.browser.tsx`) for the app-owned observer/mounting contract; the recent-activity e2e also asserts the collapsed disclosure ships exactly one `[data-lazy-frame]` host.

### Checked-in HTML Artifacts In The Gallery

`app/actions/ui/controller.tsx` streams checked-in fragments through `openLazyFile()` + `createFileResponse()` at `/ui/html/:name`, and their stylesheets at `/ui/css/:name`. Do not put a `<style>` block in the static HTML: the CSP is nonce-gated (`style-src-elem 'self'` plus the request nonce), and a static file has no request nonce, so the browser blocks the style and posts a violation. Link the sibling CSS file instead. Since `@remix-run/fs` #12507 (source `5651744e`) the descriptor opens on the first `pull()` and `cancel()` destroys the read stream and waits for `close`, so an aborted or replaced response no longer leaks a file descriptor; the route's range/conditional tests remain the app-level guard.

`app/ui/lazy-frame.demo.tsx` mounts `static-frame.html` with `Frame loading="lazy"` inside its own `overflow-y: auto` scroller. The clip matters: the built-in loading boundary is one viewport, so a frame merely below the page fold still loads; the scroll container keeps the fallback clipped until the user scrolls. `app/actions/ui/gallery-lazy-frame.test.e2e.ts` pins the zero-request state before scrolling and the single request after.

### Cost

A server-only fragment avoids a client entry, import map, and per-row serialized props. The server sends only the fallback plus frame metadata; nested user-detail work starts when the disclosure opens. The built-in fallback is server-rendered too: `/admin` ships two reserved-height slots instead of two resolved cards, and `/admin/chatlog` ships a hidden pane whose fallback is never observed until the pane opens. Keep the fallback element large enough to represent the pending content and avoid layout shifts.

---

## Frame Prefetching and the One-Shot Response Cache

**Extracted:** 2026-10-23 · **Updated:** 2026-12-17 · **Pin checked:** 2026-12-17 at remix 3.5.0 (preview release `v0.0.20261217-main-9514c0df` / source `9514c0df`; `@remix-run/component` 1.5.0)
**Vendor:** `@remix-run/component/src/runtime/prefetch.ts` (`defaultPrefetch`, `createDefaultPrefetch`, `startPrefetching`, `startViewportPrefetching`, `getIntentAnchor`), `run.ts` (`prefetch` option), installed guide `node_modules/remix/guides/06-navigation.md` §"Prefetch links before navigation".

### Why the default prefetcher is not enough here

- `app/assets/entry.tsx` replaces the runtime default with `run({ resolveFrame })`: every frame request adds `X-Remix-Frame`/`X-Remix-Target`, a one-shot `X-Agent-Prefill` payload, `cache: 'no-store'`, and the 4xx-renders / 5xx-`ErrorCard` / 401-redirect policy, then reconciles `X-Remix-Redirect-To` into `frame.src`.
- The stock default prefetcher (`createDefaultPrefetch`) fetches HTML on its own and discards it; the navigation resolves again, so the app pays a second SSR per hovered link. Its request also lacks the app's prefill and stores nothing a navigation can claim.
- **Since #12277 the strategy itself is extensible**, so the app no longer shadows it: `app/assets/frame-prefetch.browser.ts` calls `defaultPrefetch(src, options, { fetch, processFrame })` and keeps only the app policy. Remix owns request sharing/dedupe by source+target, cancellation when every caller is gone, same-origin/hash normalization, idle-deferred parsing, and the `X-Remix-Prefetch: true` GET.
- **Since #12249 the resolver delegates to `defaultResolveFrame`**, so request construction is shared too; see § Frame Navigation, Views, and Forms above.
- **Since #12384** links with an explicit `referrerpolicy` or `rel="noreferrer"` use native document navigation and are excluded from anchor-based prefetching (the browser must apply their referrer policy). The app's prefetch links set neither attribute. **#12408** reduced the JavaScript loaded by standalone `defaultPrefetch()` calls; the `defaultPrefetch(src, options, { fetch, processFrame })` contract is unchanged.
- **Since #12552** the prefetch listeners track a link's current destination instead of a one-shot "already prefetched" bit, re-evaluate visible `data-rmx-prefetch="viewport"` links when a named target frame registers/unregisters, and abort the named-frame caller when its target unmounts. `defaultPrefetch()` also records nested frames as visited entries: a frame completed in one traversal is no longer rejoined to an unrelated later fetch for the same source/target. These are listener/traversal fixes; the app hook signature and cache policy are unchanged.
- **Guide 06 now documents the vendor prefetch cache model (source `9514c0df`):** Remix ships no proprietary client prefetch cache; destination HTML reuse is driven by `Cache-Control` and asset reuse by the asset server's fingerprint/cache settings, with built-in `Save-Data`, slow-connection, and background-tab safeguards. The app intentionally keeps its one-shot in-memory cache because `securityHeaders()` marks HTML `private, no-store` and frame requests send `cache: 'no-store'`; the guide's HTTP-cache reuse path therefore cannot carry the app's prefill-bearing HTML. This is a deliberate app delta, not drift.
- **Since #12557** default prefetch hints only `<link>` declarations: stylesheets, `modulepreload` links, and declared `script`/`style`/`image`/`font` preloads. `<script src>` elements are excluded from `ProcessFrameContext.assets` and generate no hint because a frame navigation parses fetched HTML inertly and never runs those scripts; scripts the destination loads another way must be declared with `<link rel="modulepreload">` or `<link rel="preload" as="script">` (a custom `processFrame` hook can still select a script from `fragment`). The app's `processFrame` gets link-only `context.assets`; its standalone non-`ok` fallback `prefetchFrameAssets` now parses only `link[href]`/`<template>` (also skipping `<script src>`), while `prefetchFrameAssetElements` keeps explicit script support for a custom hook and existing-document dedupe.

### Wiring

- `app/assets/frame-prefetch.browser.ts` — the one-shot cache:
  - `prefetchFrame(src, options)` is the `PrefetchFrame` hook and now a thin wrapper over `defaultPrefetch`. It forwards `options` unchanged (including the automatic trigger's `element` and the caller signal, so the vendor owns caller attribution and cancellation). Its `fetch` override adds `X-Agent-Prefill` + `cache: 'no-store'`, deletes `init.signal` (see below), classifies the response with `classifyFrameResponse(..., { mode: 'prefetch' })`, and stores a **clone** only when a real navigation would render it. The original goes back to the vendor parser.
  - `processFrame(_prefetchReferences, context)` ignores the vendor discovery and feeds the already-parsed, link-only `context.assets` (#12557) into `prefetchFrameAssetElements`, so the HTML is parsed once. It only runs asset hints for responses this warm actually cached.
  - `claimPrefetchedFrame(url, target, signal)` returns a stored entry **or awaits the in-flight store** (not the vendor's idle parse), honoring the navigation signal. `takePrefetchedFrame` is the sync claim; `clearPrefetchedFrames()` bumps the generation and drops every entry.
  - Key is `target + ' ' + absolute href` with the hash stripped (the vendor fetch URL has no fragment); entries are single use, TTL 10 s, max 8, and consuming one clears the rest.
- `app/assets/frame-asset-prefetch.browser.ts` — `prefetchFrameAssetElements(elements, baseUrl)` is the production hint creator (it still accepts an explicitly selected script, though production passes only vendor links); `prefetchFrameAssets(response, sourceUrl)` is the standalone response-based path used by tests and for the rare non-`ok` fragment (see below), and its `collectElements` mirrors #12557 by skipping `<script src>`; `frameFragmentBaseUrl(fragment, responseUrl)` resolves the first `<base href>`. `clearPrefetchedAssets()` is the test-only pending-hint cleanup.
- `app/assets/frame-response.browser.tsx` — one navigation request path through `defaultResolveFrame`; `classifyFrameResponse` is total over the vendor's rejected responses and is reused by the prefetcher.
- `app/assets/entry.tsx` — `run({ prefetch })`; `resolveFrame` **awaits** `claimPrefetchedFrame` for a plain GET (method `get`/undefined, no `formData`), deletes the prefill entry on a hit, reconciles the redirect header for both cached and fetched responses, and only clears + fetches when the claim misses.

### Navigation request coalescing (2026-12-08)

The prefetch cache above is for one-shot warms. A separate manager coalesces
**real navigations**: `app/assets/frame-request-manager.browser.ts` keys a
pending GET by URL + `X-Remix-Target` + the request variant (headers,
credentials, mode, cache, redirect, referrer, referrerPolicy, integrity),
runs one fetch, and replays its body into each caller's own `ReadableStream`.
`frame-response.browser.tsx` routes its `defaultResolveFrame` fetch override
through it, so two frames navigating to the same source at once share one SSR
while each still receives an unconsumed `Response` (and its own commit
callback). Invariants:

- **One fetch per variant; callers own their body.** A canceled caller leaves
  the shared fetch alive until the last consumer aborts; the body prefix is
  retained only while a new caller can still join. `FrameResponse` preserves
  `url`/`redirected`/`type` and `clone()`, because `defaultResolveFrame`
  attaches the frame commit to the returned response object.
- **Resolve the default fetch at call time.** `createFrameRequestManager`
  must default to `(url, init) => globalThis.fetch(url, init)`, not capture
  `globalThis.fetch` at module load. Browser tests replace `window.fetch`
  after import; a module-load capture silently bypasses the stub and hits the
  network, which surfaces as undefined request assertions.
- **Drain a non-GET stub response.** Mutations bypass the manager's stream
  replay, so a test `TransformStream` writer blocks with no reader. Start
  `response.text()` before writing/closing the stub body, or the test hangs
  until the runner's file-progress timeout.
- **A mutation invalidates.** Any non-GET clears pending entries and clears
  again after it settles, so a GET that starts during a mutation cannot join
  pre-mutation data; `invalidate()` drops the current set explicitly.
- **Tear down with the document.** `entry.tsx` drops pending entries on
  `pagehide` (without aborting the owner, so a bfcache restore can coalesce
  again) and aborts the owner before the fatal card disposes the runtime, so a
  bfcache restore cannot inherit a half-read shared response.
- Tests: `app/assets/frame-request-manager.test.browser.ts` covers target
  isolation, mutation invalidation, one-caller abort vs. survivor, all-callers
  abort, and `invalidate()`. The resolver suites
  (`frame-response.test.browser.ts`, `frame-prefetch.test.browser.ts`) still
  cover the surrounding request policy.

### Invariants

- **A prefetch must never navigate the document.** `classifyFrameResponse(..., { mode: 'prefetch' })` never yields a navigation action; redirect-with-`target`, 401, 5xx, and non-HTML bodies are simply not cached. Only navigation mode calls `window.location.assign`.
- **Never consume `agentPrefillMap` during a prefetch.** The warmed HTML already contains the prefilled content; deleting the one-shot entry would starve a later navigation that misses the cache. The hit path deletes it; the real fetch keeps deleting on `response.ok`.
- **A prefetch GET must not consume one-shot session flash (2026-12-25; extended to addressed messages 2026-12-26).** Prefetch requests are real GETs through `session()`; the session save clears pending `session.flash` values on any request. `app/middleware/prefetch-flash.ts` (`preserveFlashOnPrefetch()`, wired after `session()`/`flashUntilRead()` in `app/middleware/root.ts`) marks the session with `preserveSessionFlash()` for GETs carrying `X-Remix-Prefetch: true` while `FLASH_KEYS` are pending, so `mergeSessionWrites` keeps the pending flash (a newer concurrent flash still wins) instead of consuming it, and marks the response `X-Remix-Prefetch-Flash: true`. `app/middleware/flash-until-read.ts` now detects the same prefetch GET, constructs `FlashUntilRead(session, { preserve: true })` so `get()` returns the waiting message without `unset()`ing it and records `preservedRead`; the middleware then wraps the response with the same `X-Remix-Prefetch-Flash: true` header, so the client cache discards the fragment and the real navigation fetches fresh HTML that renders and consumes it. `app/assets/frame-prefetch.browser.ts` skips caching and asset hints for a marked response; `frameRedirects()` forwards `X-Remix-Prefetch` on its internal follow. Shared header constant lives in browser-safe `app/utils/prefetch-flash.ts` (listed in `remix.json` `allowFiles`). Tests: `app/middleware/prefetch-flash.test.ts`, `app/middleware/flash-until-read.test.ts`, `app/utils/session-storage-merge.test.ts`, `app/assets/frame-prefetch.test.browser.ts`, `app/middleware/frame-redirect.test.ts`. This mirrors the demo's rule to exclude Login from prefetch because rendering it consumes session flash. Admin lists/clients/messages/verwaltung grids can now safely prefetch their own GET path while an undo/focus mailbox is pending; the real navigation still consumes the message once.
- **A click that beats the warm must await it, not refetch.** The runtime starts the prefetch on `pointerdown`, tens of ms before the click navigation. `claimPrefetchedFrame` awaits the **store** promise (resolved in the `fetch` override as soon as the response is cached), not the whole `defaultPrefetch` promise, so it does not wait for the vendor's idle parse and asset discovery. `clearPrefetchedFrames()` only runs after the claim misses. Do not reorder this into a sync `take` + clear.
- **The prefetch caller's `options.signal` must not reach the shared fetch.** Since #12277 the hook receives a per-caller signal that aborts when the anchor loses eligibility or is removed — and for links inside the navigating frame (the appointment week arrows, `app/ui/appointment-sidebar.tsx`) the commit that consumes the warm is exactly what removes the anchor. Forwarding that signal to `fetch` errors the cached response body while the frame runtime is still reading it, which surfaces as the app's fatal `"signal is aborted without reason"` card after the URL has already advanced. `prefetchFrame` only checks `signal.aborted` before starting and deletes `init.signal` before the request; the shared request stays independent, mirroring the vendor default (abort only when every owner is gone; page unload cancels it). Guarded by `frame-prefetch.test.browser.ts` §"keeps a warmed response readable after its prefetch caller aborts".
- **An aborted caller must not populate the cache.** The `fetch` override checks the outer caller signal before storing; a caller that aborts while the response is in flight leaves no entry. Guarded by §"does not store a response for a caller that aborts before it arrives".
- **Only plain GETs are warmable.** Cache lookups are gated on `isPlainGet`; `frame.reload({ method, body })` POSTs and form-data GETs bypass the cache entirely (the key does not encode method or body). The prefetch hook itself is GET-only.
- **Safari traversal scroll with warmed frames.** Since #12274, when a traversal renders from content that is already available (including a response claimed from this cache), WebKit restores the destination scroll after the frames render instead of keeping the page-being-left's position. Warmed back/forward navigation therefore no longer lands at the wrong offset. The app's `scroll-restoration` e2e guards the window-scroll case; nested `[data-page-scroller]`/`[data-grid-scroll]` reset remains app-owned (`app/ui/page-scroll-reset.browser.tsx`).
- **5xx is never cached.** The recovery card is a client-side component, not a reusable fragment; 4xx validation fragments are cached because a real navigation renders them.
- **CSP nonces.** Frame fragments carry the nonce of the response that rendered them. Reuse is same-document and short-lived; the app's frame content has inert JSON scripts plus import maps that the runtime appends with the installed map's nonce. Do not introduce executable `nonce={getCspNonce()}` inline scripts into frame fragments — a warmed copy would carry a stale nonce.
- **Warm requests are `priority: 'low'` and `cache: 'no-store'`**, matching the old app warmer, so a hover warm does not compete with the navigation it accelerates and nothing lands in the HTTP cache; navigation requests keep the browser default. The vendor also sends `X-Remix-Prefetch: true`.
- **`rel=prefetch` is feature-gated per engine.** WebKit (Playwright 27.2) reports `link.relList.supports('prefetch') === false`, while Chromium and Firefox report `true`. `prefetchAsset()` skips hint creation on WebKit, so a warm still serves the frame HTML but destination assets start cold; do not remove the guard. The opt-in WebKit browser suite asserts the no-op path.
- **Asset hints are part of the warm.** `defaultPrefetch` parses the HTML once; `processFrame` passes its link-only `context.assets` (#12557) to `prefetchFrameAssetElements`, which honors `<base href>`, skips assets the document already has, dedupes by `href`/`as`/`crossorigin`/`integrity`/`referrerpolicy`, and removes each hint on `load`/`error`. Since #12557 destination `<script src>` tags are inert and never hinted; declare scripts with `<link rel="modulepreload">` or `<link rel="preload" as="script">`, or let a custom hook select them from `context.fragment`. Hints are independent of the one-shot HTML cache: `clearPrefetchedFrames()` does not remove them, because a destination entry module or stylesheet stays useful after the one-shot fragment is invalidated. Do not run scripts from the parsed HTML or inject its nonce-bearing nodes.
- **A 4xx fragment is cached but is not vendor-parsed with `ok`.** `defaultPrefetch` only calls `processFrame` for `ok` HTML, so the `fetch` override runs `prefetchFrameAssets(copy, url)` for a stored non-`ok` fragment — the old warmer discovered its assets too. Rare path; the fragment is parsed twice only there, and standalone discovery follows the same #12557 link-only rule (so `<script src>` is skipped there as well).
- **Targeted warms resolve against the most recent `run()`.** Since #12245 the named-frame registry is per runtime; the module-level `prefetch(href, { target })` lookup (`prefetch.ts` → `getNamedFrame`) reads the frames published by the most recently started `run()`. The app starts one runtime in `app/assets/entry.tsx`, so the target lookup is unaffected; a second `run()` in the same document would redirect targeted warms to its own frames.
- **Head reconciliation is not vendor-identical.** The app-owned hints are outside the vendor's internal `pendingPrefetchLinks` WeakSet, which `frame.ts`'s head diff preserves. A top-level frame navigation can therefore remove an in-flight app hint without firing `load`/`error`. `prefetchAsset()` treats a disconnected pending hint as stale and re-creates it, and a 15 s fallback timer clears a hint that never settles; without both, the pending promise would suppress that asset for the rest of the document's lifetime. (`prefetchFrameAssetElements` deliberately does **not** call the vendor's `prefetchReferences()`, which would register the hints in that WeakSet but drop the app's stale-hint rules.)
- **Viewport prefetch uses the same override.** `startPrefetching(signal, prefetch)` installs the app's hook and still starts `startViewportPrefetching()`; the observer calls the active `prefetchFrame`, so `data-rmx-prefetch="viewport"` warms through the app's one-shot cache. Since #12256 a link that enters view during a scroll — including in a nested scroller, because the listener is capturing on `document` — waits 150 ms after the last scroll and is prefetched only if still visible; links already in view without a scroll prefetch immediately. Since #12286 pending viewport warms pause while `document.hidden` and recheck intersections/eligibility on `visibilitychange`, and disposal clears the timer/queue. The vendor's idle-deferred parse now applies to the app hook too; the cache store still happens at the fetch, so a fast click is not delayed by it. The #12552 destination-mutation path is guarded end-to-end by `app/actions/admin/admin-nav-prefetch.test.e2e.ts` §"warms a changed destination after the hover intent completed": after a completed hover warm, the test mutates the anchor href and dispatches pointerdown, then asserts the runtime issues a prefetch for the new URL.

### Adoption points

Intent anchors: admin-lists filter tabs (Alle/Mit Elementen/Leer) and numbered page links, admin-users filter tabs, the appointment-sidebar week arrows, the admin sidebar's frame-navigation section links (via `NavLink`'s `prefetch` prop; document links and the active item stay unmarked), and the `/lists` sidebar's prev/next pager (always visible, so `intent`, not `viewport`). Every admin/client grid pager's prev/next uses `data-rmx-prefetch="viewport"` — lists, users, appointments, messages, offerings, offering configs, resources, uploads, webhook requests, chatlog, and the clients grid. These links enter view only at the grid footer, so the runtime's scroll settle avoids warming links passed on the way; the numbered page links stay intent-only so a visible pager does not warm every page in its window. The runtime reads intent anchors **on the anchor itself** (`getIntentAnchor` → `a[href][data-rmx-prefetch="intent"]`) and viewport anchors through the observer's `getRequest` (`data-rmx-prefetch === 'viewport'`), so add the attribute per link. Prefer same-origin GET anchors that already carry `data-rmx-target`; skip `data-rmx-document` links (runtime filters them), downloads, and JS-triggered reloads (a reload with no anchor never prefetches). Do not mark grid rows or filter tabs viewport: they are visible on load, so each would start a full SSR warm immediately.

### Measuring whether a warm pays

Two questions need separate answers: *does the click claim the warm?* and *is the warm worth its SSR?* A navigation-only test answers neither reliably.

1. **Request-count guard (correctness).** In the e2e, attach the request listener before `goto`, hover/focus the marked anchor, wait for the `x-remix-frame: true` response, assert one request, click, and assert the count is still one. Start intent listeners before `hover()`; for viewport anchors attach before `goto` because an already-visible pager warms on load. A claim miss still navigates, so a URL-only assertion hides the duplicate SSR this guards.
2. **Cold/warm wall-clock probe (benefit).** Alternate cold and warm runs from a fresh document (a reload resets the one-shot cache):
   - cold: remove `data-rmx-prefetch` in the DOM, then click normally (keeps the real hit-test/navigation path);
   - warm: hover, wait for the prefetch response, then click;
   - measure click → URL + destination marker visible, alternate the order, and take medians.
   - **Re-arm the pointer before every hover:** `await page.mouse.move(2, 2)` after `goto`. If the pointer is still at the link's old coordinates after a reload, Firefox may not emit a new `pointerover`, so the intent timer never starts and the "warm" run silently measures a cold click.
   - Local test-DB results (2026-11-24): admin sidebar ~99/89 ms saved (Chromium/Firefox), `/lists` pager ~41/65 ms. Production RTT adds to the win, but the click still pays reconcile/hydration and every hovered anchor costs one authenticated SSR. Treat this as a benefit/regression signal, not production telemetry; use the vendor's `X-Remix-Prefetch: true` header to measure real hit rates.

### Tests

- `app/assets/frame-prefetch.test.browser.ts` — single use, concurrent dedupe, in-flight claim (one request), abort-while-waiting, target keying, cross-origin skip, sibling invalidation, refused responses, plus the vendor request policy (`X-Remix-Prefetch`, low priority, no-store, prefill header), 4xx caching/readability, clone-vs-original, the aborted-in-flight regression, and the non-cacheable 5xx/401/non-HTML matrix.
- `app/assets/frame-asset-prefetch.test.browser.ts` — stylesheets/modulepreloads and declared script/image/font preloads, the #12557 omission of `<script src>` through both standalone discovery and `prefetchFrame()` wiring, explicit script selection for a custom hook, `<base>` resolution, nested templates, document dedupe, `imagesrcset`/media skips, non-HTML/partial responses, and re-creation after a disconnected hint. Uses a `MutationObserver` plus a bounded `waitFor` poll because hints disappear on the first 404; do not assert on the live DOM after a fixed sleep.
- `app/actions/admin/admin-nav-prefetch.test.e2e.ts` — the admin sidebar: hover "Benutzer", assert one `admin-content` fragment request, click, assert the URL moved to `/admin/users` with the count still 1. It also asserts the rendered link carries `data-rmx-prefetch="intent"` and `data-rmx-target="admin-content"`, while the active "Dashboard" link is unmarked. Passes on Chromium and Firefox.
- `app/actions/lists/lists-sidebar-prefetch.test.e2e.ts` — the `/lists` sidebar pager: seed 20 lists for a dedicated customer, hover "Nächste Seite", assert one `lists-content` request, click, assert `offset=15` with the count still 1. Passes on Chromium and Firefox. Cold/warm numbers are in § Measuring whether a warm pays.
- `app/actions/admin/admin-lists-prefetch.test.e2e.ts` — the real runtime. Intent: hover the marked "Leer" tab, assert one fragment request, click, assert the count stays 1 and the URL moves to `status=empty`. Viewport: seed 11 lists under a unique filter, open the filtered grid, scroll the pager's "Nächste Seite" link into view, assert one fragment request, click, assert the URL moves to `offset=10` and the count stays 1. Both pass on Chromium and Firefox.
- `app/actions/client/clients-prefetch.test.e2e.ts` — the separate `app/actions/client/grid-page.tsx` pager against the seeded 200 clients: scroll "Weiter" into view, assert one fragment request, click, assert `offset=15` and the count stays 1. Passes on Chromium and Firefox.
- Attach the request listener and `waitForRequest` **before** `goto` in both e2e tests: a pager already in view prefetches on load, so attaching after the grid appears misses the warm. Match on path + `offset` + `x-remix-frame: true`, then assert the count is still 1 after the click.
- `app/assets/frame-asset-prefetch.test.browser.ts` § WebKit — when `relList.supports('prefetch')` is false, the suite awaits `prefetchFrameAssets()` and asserts zero hint elements; the hint-shape assertions remain on Chromium/Firefox.
- `app/assets/frame-response.test.browser.ts` § `classifyFrameResponse` — the prefetch-mode decisions (5xx/401/redirect/non-HTML yield no cacheable render, 4xx HTML renders) and the navigation-mode policy; prefill is consumed only on a navigation.
