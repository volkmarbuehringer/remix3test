# E2E Boundary Inventory

The e2e suite protects integration boundaries that a `render()` browser test
cannot reproduce. Client behavior belongs in `*.test.browser.tsx`: component
state, keyboard/focus, stubbed fetch, DOM geometry, and frame behavior driven by
`render()`/`run()` with a stubbed `resolveFrame`.

Use this inventory when a test looks like client behavior. A case may move only
when the browser test fails for the same regression; otherwise keep one e2e case
per boundary below.

Current shape across the chapter-13/15 audits (2026-11-12 onward):

- e2e: 44 files / 48 suites / 224 tests (224 pass, ~720 s) → 42 / 46 / 220
  (220 pass, ~702 s) → 43 / 47 / 224 (224 pass, ~716 s) after the viewport-pager
  additions (`clients-prefetch` plus the lists pager case; one test per project).
- browser: 65 files / 108 suites / 1,030 tests (1,028 pass, 2 skipped, ~62 s) →
  66 / 109 / 1,034 (1,032 pass, 2 skipped, ~64 s) → 65 / 108 / 1,020
  (1,018 pass, 2 skipped, ~65 s) after deleting the custom `LazyFrame` suite.
- 2026-11-15 §13 re-audit: 46 e2e files / 236 tests (236 pass) and 69 browser files /
  1,130 tests (1,128 pass, 2 skipped). Added cases are chapter re-audit regressions
  (frame targets, lazy frames, listener cleanup); one e2e per boundary is unchanged.
- 2026-12-16 record-store follow-up: +2 e2e files (`client-edit-form` and
  `command-palette`) covering real clientEntry hydration for the shared form schema,
  per-row View Transition types, and lazy dialog module download.
- 2026-12-29 §15 re-audit: 82 e2e files / 87 suites / 216 tests per project
  (432 pass across Chromium + Firefox), 99 browser files / 158 suites / 1,546
  tests, and 254 server files / 434 suites / 2,820 tests (2,818 pass, 1 skipped,
  1 todo). The 14 e2e files added since 2026-12-15 are inventoried below: real
  frame PRG/hydration and reused-control sync (`admin-page-size-sync`,
  `admin-users-form`, `report1-filter-sync`), server-confirmed undo rows
  (`admin-lists`, `admin-messages`, `client`, `lists`, `verwaltung`), DB
  persistence (`lists-clear-all`, `lists-nested`), the real frame 5xx recovery
  path (`service-unavailable`), and shell/viewport geometry
  (`appointments-new-table-fit`, `home-layout`, `app-footer`). None duplicates
  a client-only browser case.
- 2026-12-15 §13 re-audit: 66 e2e files / 70 suites / 356 tests (178 per project) and
  88 browser files / 141 suites / 1,382 tests. The 20 e2e files added since the
  previous audit (prefetch/claim HTTP, post-hydration frame GETs, SSE refreshes,
  real pointer/viewport contracts, document-shell structure) are inventoried below
  and keep one case per integration boundary; client-state assertions remain in
  `*.test.browser.tsx`. The run also exposed three stale throwaway probes under
  gitignored `tmp/` (`prefetch-benchmark.test.e2e.ts`,
  `prefetch-pagination-benchmark.test.e2e.ts`, `debug-lists.test.ts`) that the
  default globs were executing; they were deleted and `test/utils.test.ts` now
  guards `tmp/` against leftover test files.

## Boundary classes

- **HTTP/SSR**: real router response, cookies/auth, server-rendered markup.
- **Frame/navigation**: real frame swap, named-target registration, history
  replace, view transitions, scroll restoration.
- **Persistence**: real DB row, `If-Match`, upload/download/zip/PDF bytes.
- **Security/streaming**: CSP enforcement/report delivery, SSE/EventSource.
- **Viewport/shell**: real page shell and viewport media queries that the
  browser iframe cannot resize.
- **Platform pointer/keyboard**: real hover hit-testing and native
  keyboard/Escape semantics.

## Manual-only checks

- **`ConnectionIndicator` window-mode reload** (`app/ui/connection-indicator.browser.tsx`,
  `reloadMode="window"`): `window.location.reload()` is unforgeable in Chromium, so a
  browser test reloads the suite document and hangs. The `skipReloadParams` browser case
  still covers the early-return guard; the actual reload stays manual. No production page
  currently opts into window mode (framed pages use `handle.frame.reload()`), so re-check
  this branch if a standalone page adopts it.

## Inventory

| File                                                                  | Boundary retained                                                           | Notes                                                                                                                 |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `app/actions/admin/admin-grid-floating-actions.test.e2e.ts`           | SSR grids + real hover + 1200px media query                                 | Uses the production users/chatlog grids and real pointer hover.                                                       |
| `app/actions/admin/admin-grid-scroll.test.e2e.ts`                     | Frame paging + nested scroll reset                                          | Also keeps the real page-shell bounded-grid geometry.                                                                 |
| `app/actions/admin/admin-grids-responsive.test.e2e.ts`                | Real routes at 390px and viewport cookie                                    | Browser fixtures cannot resize the suite iframe.                                                                      |
| `app/actions/admin/admin-page-size-sync.test.e2e.ts`                  | Frame PRG saves/resets page size; reused select/input resync                | Real frame POST/PRG and live-value reconciliation need the runtime.                                                   |
| `app/actions/admin/admin-users-form.test.e2e.ts`                      | Real clientEntry hydration validation + server 400 re-render                | Shared `form.Context` and frame panel switching need hydration and SSR.                                               |
| `app/actions/admin/admin-lists-owner.test.e2e.ts`                     | Real DB join/filter into the users grid                                     | Owner drill-down is server data.                                                                                      |
| `app/actions/admin/admin-lists-prefetch.test.e2e.ts`                  | Real runtime prefetch/claim HTTP                                            | `render()` never boots the prefetch wiring.                                                                           |
| `app/actions/admin/admin-nav-prefetch.test.e2e.ts`                    | Real admin sidebar prefetch/claim + failed-POST cache clear                 | Only `run({ prefetch })` starts the intent listeners; the mutation probe needs the real resolver.                     |
| `app/actions/admin/admin-row-actions-overlay.test.e2e.ts`             | Floating-kebab overlay on uploadnew/webhook-requests/uploads/messages grids | Shared `table.floating*` CSS contract plus hydrated overlay in seeded grids.                                          |
| `app/actions/admin/admin-users-filter-autocomplete.test.e2e.ts`       | Filter autocomplete frame GET inside `admin-content`                        | Frame-targeted GET once + URL/search-state update need the real frame runtime.                                        |
| `app/actions/client/client-grid-filter-autocomplete.test.e2e.ts`      | Client Lab + service-backed filter autocomplete frame GET                   | Preserves sort/order/status in URL/hidden inputs; external service stub on port 0 exercises the HTTP adapter.         |
| `app/actions/client/clients-prefetch.test.e2e.ts`                     | Real runtime prefetch/claim HTTP on the clients grid pager                  | Covers the separate `client/grid-page.tsx` pager; `render()` never boots prefetch.                                    |
| `app/actions/client/client-edit-form.test.e2e.ts`                     | Real clientEntry hydration + frame View Transition type                     | Shared `form.Context` validation and row→panel transition type need the real runtime.                                 |
| `app/actions/admin/admin-users-pdf.test.e2e.ts`                       | Real PDF download through the frame                                         | Binary response and `Content-Disposition`.                                                                            |
| `app/actions/admin/chatlog/chatlog-detail-frame.test.e2e.ts`          | Real nested frame selection + lazy frame load                               | Named-frame handle, nested lazy frame, and list scroll retention need the runtime.                                    |
| `app/actions/admin/fragments/lazy-frames.test.e2e.ts`                 | Real dashboard fragment + frame route requests                              | Built-in lazy frames are vendor-tested; this proves the shipped fragment wiring and close/reopen retention.           |
| `app/actions/admin/frame-form-detached-submitter.test.e2e.ts`         | Real navigation listener/frame form path                                    | Only `run()` installs the document submit + Navigation API listeners.                                                 |
| `app/actions/admin/lists/lists-delete-undo.test.e2e.ts`               | Server-confirmed delete/restore + DB + frame notice                         | Real soft-delete/restore POSTs and frame rendering.                                                                   |
| `app/actions/admin/lists/lists-frame-history.test.e2e.ts`             | Real history replace contract                                               | Navigation API history entry identity.                                                                                |
| `app/actions/admin/lists/lists-frame-transition.test.e2e.ts`          | Real frame commit + document View Transition                                | The scoped grid ⇄ editor transition only exists in the runtime commit hook.                                           |
| `app/actions/admin/lists/lists-ux.test.e2e.ts`                        | Real frame search/focus, phone SSR layout, editor navigation                | Hover/focus and viewport behavior need the real page.                                                                 |
| `app/actions/admin/messages/messages-delete-undo.test.e2e.ts`         | Server-confirmed delete/restore + audit cleanup + DB                        | Real soft-delete/restore POSTs and frame notice.                                                                      |
| `app/actions/admin/messages/messages-ux.test.e2e.ts`                  | Real frame search/focus + phone SSR layout                                  | Same boundary as admin lists.                                                                                         |
| `app/actions/admin/uploads/uploads-bulk-delete.test.e2e.ts`           | Real POST + in-frame banner + DB rows                                       | Mutation and frame reload.                                                                                            |
| `app/actions/admin/uploads/uploads-bulk-download.test.e2e.ts`         | Real ZIP download                                                           | Binary response.                                                                                                      |
| `app/actions/admin/uploads/uploads-context-menu.test.e2e.ts`          | Real right-click menu + delete form + DB                                    | Pointer menu and mutation.                                                                                            |
| `app/actions/admin/uploads/uploads-dropzone.test.e2e.ts`              | Real upload/frame reload/file persistence                                   | File input and frame state survive a navigation.                                                                      |
| `app/actions/admin/uploads/uploads-pdf-export.test.e2e.ts`            | Real PDF download                                                           | Binary response.                                                                                                      |
| `app/actions/admin/uploads/uploads-ux.test.e2e.ts`                    | Real frame filter + phone page scroll                                       | Viewport and real grid shell.                                                                                         |
| `app/actions/agent-events/agent-events-frame-redirect.test.e2e.ts`    | Real frame redirect + host page retention                                   | Frame runtime behavior.                                                                                               |
| `app/actions/appointment/appointment-grid-week-nav.test.e2e.ts`       | Real server-rendered week navigation                                        | Frame/server contract.                                                                                                |
| `app/actions/appointment/appointment-sidebar-layout.test.e2e.ts`      | Real SSR flex ratio                                                         | Retained: the production sidebar module imports server-only CSRF middleware, so it cannot load in the browser bundle. |
| `app/actions/appointments-new/appointments-new-frame-nav.test.e2e.ts` | Real frame navigation, wizard, body scroll lock                             | Frame + shell behavior.                                                                                               |
| `app/actions/appointments-new/appointments-new-table-fit.test.e2e.ts` | 1440px wireframe table/header geometry                                      | Viewport/shell CSS measurement; browser iframe cannot resize.                                                         |
| `app/actions/auth/auth-responsive.test.e2e.ts`                        | Real public auth routes at 390px                                            | Route/SSR matrix.                                                                                                     |
| `app/actions/client/client-delete-undo.test.e2e.ts`                   | Server-confirmed delete/restore + DB + frame notice                         | Real soft-delete/restore POSTs and frame rendering.                                                                   |
| `app/actions/client/service-unavailable.test.e2e.ts`                  | Unavailable service renders inline frame error without reload               | Frame 5xx recovery classification needs the real resolver.                                                            |
| `app/actions/home/home-layout.test.e2e.ts`                            | Landing sections + compact footer fit inside 1440x900                       | Real viewport/shell geometry.                                                                                         |
| `app/actions/home/home-nav-responsive.test.e2e.ts`                    | Real document/client navigation + native Escape + drawer geometry           | Needs the page header containing block and native `<dialog>` keyboard path.                                           |
| `app/actions/lists/lists-clear-all.test.e2e.ts`                       | Confirm dialog + autosave clears JSONB items in DB                          | Real dialog/hydration + PATCH persistence.                                                                            |
| `app/actions/lists/lists-client-edit.test.e2e.ts`                     | Real autosave/DB writes/draft persistence                                   | Includes the view-only sort no-PATCH negative window.                                                                 |
| `app/actions/lists/lists-client-importmap.test.e2e.ts`                | Real asset/import-map hydration                                             | The import map is server-shipped.                                                                                     |
| `app/actions/lists/lists-client-nav.test.e2e.ts`                      | Real frame navigation + pending-edit flush                                  | Navigation/DB ordering.                                                                                               |
| `app/actions/lists/lists-client-ops.test.e2e.ts`                      | Real drag merge/copy/move DB writes                                         | Mutation endpoints and `If-Match`.                                                                                    |
| `app/actions/lists/lists-compact-layout.test.e2e.ts`                  | Real page shell at 390/820/1440                                             | Browser iframe cannot resize.                                                                                         |
| `app/actions/lists/lists-delete-undo.test.e2e.ts`                     | Server-confirmed sidebar undo/restore + focus + DB                          | Real soft-delete/restore POSTs and frame/shell focus behavior.                                                        |
| `app/actions/lists/lists-nested.test.e2e.ts`                          | Nested snapshot insert/toggle/move/delete persists through DB               | Real DB JSONB round trips + hydration + frame reload.                                                                 |
| `app/actions/lists/lists-malformed-payload.test.e2e.ts`               | Malformed JSONB rows through summary/editor/admin HTTP paths                | Pins renderer behavior on poisoned DB rows seeded and cleaned by prefix.                                              |
| `app/actions/lists/lists-pdf-export.test.e2e.ts`                      | Real PDF download                                                           | Binary response.                                                                                                      |
| `app/actions/lists/lists-row-toolbar.test.e2e.ts`                     | Real pointer hover + focus + view transition                                | Hover hit-testing is not available in `render()`.                                                                     |
| `app/actions/lists/lists-sidebar-autocomplete.test.e2e.ts`            | Sidebar filter autocomplete frame reload/focus/Escape                       | Frame-targeted GET + Escape clear-and-search need the real navigation path.                                           |
| `app/actions/lists/lists-sidebar-menu.test.e2e.ts`                    | Production menu actions + mutations + phone geometry                        | Slimmed: menu open/close/focus/dismissal lives in the browser suite.                                                  |
| `app/actions/lists/lists-sidebar-prefetch.test.e2e.ts`                | Lists sidebar pager intent prefetch + claim HTTP                            | Prefetch/claim is runtime-only; pager is outside the scroll container.                                                |
| `app/actions/lists/lists-view-controls.test.e2e.ts`                   | SSR status counts + viewport strip geometry                                 | Slimmed: status/hide-done/view-sort transitions live in the browser suite.                                            |
| `app/actions/mobile-route-matrix.test.e2e.ts`                         | Real route matrix at 390px                                                  | Route/SSR matrix.                                                                                                     |
| `app/actions/notifications/notifications-bell-read.test.e2e.ts`       | Real DB read + soft navigation + bell client state                          | Mutation plus surviving layout state.                                                                                 |
| `app/actions/notifications/notifications-live.test.e2e.ts`            | Real SSE broadcast → in-place inbox frame refresh + POST forms              | Subscription, redirect-manual fetch and frame reload need the live runtime.                                           |
| `app/actions/scroll-restoration/scroll-anchoring.test.e2e.ts`         | Real history traversal + scroll anchoring                                   | Navigation/history contract.                                                                                          |
| `app/actions/scroll-restoration/scroll-restoration.test.e2e.ts`       | Real history traversal + scroll restoration                                 | Navigation/history contract.                                                                                          |
| `app/actions/settings/settings-flash-announcement.test.e2e.ts`        | In-frame PRG flash mirrored into persistent live region                     | Needs real frame redirect + shell `FlashAnnouncer` hydration.                                                         |
| `app/actions/settings/settings-responsive.test.e2e.ts`                | Real settings routes at 390px                                               | Route/SSR matrix.                                                                                                     |
| `app/actions/support-agent/no-js-gate.test.e2e.ts`                    | Real no-JS POST + 303 flash                                                 | No-JS server path.                                                                                                    |
| `app/actions/ui/gallery-lazy-frame.test.e2e.ts`                       | Real viewport-triggered lazy frame                                          | Built-in lazy-frame deferral needs real scroll geometry.                                                              |
| `app/actions/ui/gallery.test.e2e.ts`                                  | Real asset URL/import map + nested client-entry hydration                   | Gallery ships its own assets.                                                                                         |
| `app/actions/verwaltung/grid-floating-actions.test.e2e.ts`            | Four Verwaltung grids floating-kebab CSS + hydrated overlay                 | Hover/pointer hit-testing and media query need the real grid shell.                                                   |
| `app/actions/verwaltung/offering-configs-ux.test.e2e.ts`              | Live-search frame GET, week presets/transfer, error focus                   | Frame reload, focus retention and form-error focus need the real page.                                                |
| `app/actions/verwaltung/report1-filter-sync.test.e2e.ts`              | Report1 filter controls reset after frame/document navigation               | Reused-control reconciliation after URL-driven frame GET.                                                             |
| `app/actions/verwaltung/offerings-filter-autocomplete.test.e2e.ts`    | Offerings filter autocomplete frame GET + Escape semantics                  | Preserves status/period/sort in URL and hidden inputs; popup is portaled/animated.                                    |
| `app/actions/verwaltung/offerings-row-menu.test.e2e.ts`               | Offerings row action menu + navigation                                      | Real pointer kebab and frame navigation.                                                                              |
| `app/actions/verwaltung/resources-ux.test.e2e.ts`                     | Resource live search, capability search, live-region footer, focus          | Frame swap + focus retention + live-region mirroring need the real shell.                                             |
| `app/actions/verwaltung/verwaltung-delete-undo.test.e2e.ts`           | Server-confirmed delete/restore for configs/offerings/appointments + DB     | Real soft-delete/restore POSTs, joins, and frame focus.                                                               |
| `app/assets/root-error-handling.test.e2e.ts`                          | Unhandled rejection → fatal card in the real runtime                        | Only the shipped root entry binds the browser error takeover.                                                         |
| `app/middleware/security-headers.test.e2e.ts`                         | Real CSP headers/violations/report delivery                                 | Security boundary.                                                                                                    |
| `app/ui/document-head-resources.test.e2e.ts`                          | Real client-side navigation head persistence                                | Browser document/navigation behavior.                                                                                 |
| `app/ui/app-footer.test.e2e.ts`                                       | Shared footer on public, legal, and app route surfaces                      | Real SSR route matrix across layout shells.                                                                           |
| `app/ui/command-palette.test.e2e.ts`                                  | Lazy dialog module download + real role-filtered keyboard open              | The dynamic import boundary and Ctrl/Cmd+K runtime path only exist in the browser entry.                              |
| `app/ui/header-tooltip.test.e2e.ts`                                   | Portaled header tooltip paint order, theme tokens, focus                    | `elementFromPoint`/computed stacking need the real shell.                                                             |
| `app/ui/icon-affordance-labels.test.e2e.ts`                           | Accessible names for icon-only controls across rendered pages               | Audits SSR markup after real navigation including client entries.                                                     |
| `app/ui/overlay-root.test.e2e.ts`                                     | Shell overlay destination outside the page scroller                         | Real document structure; browser fixture has no shell.                                                                |
| `app/ui/toast-frame-survival.test.e2e.ts`                             | Toast host survives an appointment-content frame swap                       | Same-document swap vs document reload needs load counting + runtime portal.                                           |
| `app/ui/toast-host.test.e2e.ts`                                       | Dispatched toast renders in the shell overlay root                          | Shell host + portaled destination in the real document.                                                               |
| `app/ui/view-transitions.test.e2e.ts`                                 | Real document navigation + `pageswap`/`pagereveal`                          | Cross-document transition contract.                                                                                   |

## Moved to the browser suite

| Former e2e                                                 | Browser replacement                                                                                                   | Failure mode now covered                                                                                                 |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `app/actions/settings/settings-page-size-keys.test.e2e.ts` | `app/ui/page-size-entries.test.browser.tsx`                                                                           | Both page-size entries mounted together: select→input sync, focus prefill, PageUp/PageDown/Home/End, arrows left native. |
| `app/actions/lists/lists-reorder-transition.test.e2e.ts`   | `app/actions/lists/public/lists-view-transition.test.browser.tsx` (`runs inside the platform startViewTransition...`) | Real `document.startViewTransition` wrapper: exactly one transition when supported, instant fallback otherwise.          |

## Candidate exceptions

These look like browser cases but retain e2e coverage for a concrete reason:

- **`appointment-sidebar-layout`**: importing the production sidebar pulls
  `CsrfTokenInput` → `remix/middleware/csrf` → `node:async_hooks`, which cannot
  load in the browser test bundle. Moving it would need a production import
  split, not a test-only seam.
- **`admin-grid-scroll` clients geometry**: importing `ClientGridPage` pulls
  `getSelfFrameTarget()` → `remix/middleware/async-context`. The messages paging
  case also keeps the real page-shell bounded-grid assertion.
- **Hover and viewport cases** (`admin-grid-floating-actions`,
  `lists-row-toolbar`, `lists-compact-layout`, responsive route matrices): the
  browser suite has no page-level pointer or viewport resizing.
