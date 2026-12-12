# TDD Evidence — WP1: Finish the Grid Contract

**Date:** 2026-12-12 · **Branch:** `main`
**Source:** 2026-12-12 architecture re-review, work package **WP1**
("grid consolidation half-done"). Journeys derived from the review's
verified-open findings; no `*.plan.md` supplied.

## Correction to the review's premises

- **"buildSortUrl copied in 8 files"** was stale: there is exactly one
  definition (`app/ui/mixins/admin-urls.ts`) imported by the pages. The real
  duplication was the hand-rolled `<th aria-sort><a>…arrow…</a></th>` markup
  (and the table skeleton / empty state around it). This package removes that
  markup, not the imports.
- **"Largest files remain lists-view/lists-client/admin-lists-page"**: the
  admin lists page was already on the primitives; splitting its remaining
  1,579 lines is a page-decomposition task, not part of the sort-header
  contract. Left open intentionally.

## User journey

As an admin-grid maintainer, I want every sortable grid header, table skeleton
and empty state to come from `app/ui/grid/*`, so a new grid cannot silently
drift from the accessibility contract (missing `aria-sort`, unscoped headers,
inconsistent arrows, forked empty state), and a fitness test fails when one
hand-rolls the markup again.

## Task report (RED → GREEN)

The RED reproducer is the fitness test itself: it scans every non-test `.tsx`
outside `app/ui/grid/` for `aria-sort=` / `table.thSortable` and listed all
nine offenders. It went green incrementally as each page migrated; the
remaining page (uploads) is a documented exemption.

| Step | Validation command | RED | GREEN |
|---|---|---|---|
| Grid-contract fitness test | `remix test --type server app/ui/grid/grid-contract.test.ts` | 1 fail, 9 offenders listed | 3/3 pass (0 offenders, 1 documented exemption) |
| 1/9 report1 | `remix test … report1-index.test.ts` | — | 9/9 |
| 2/9 webhook-requests | `remix test … webhook-requests/document.test.ts` | — | 18/18 |
| 3/9 appointments-new | `remix test … appointments-new/controller.test.ts` | caption duplicated the once-only "Meine Termine" marker → 41/42 | 42/42 |
| 4/9 verwaltung appointments | `remix test … appointments-{index,create,destroy,update}.test.ts` | — | 58/58 |
| 5/9 offerings | `remix test … offerings-{index,resolve}.test.ts` | — | 29/29 |
| 6/9 messages | `remix test … admin-messages.test.ts` | — | 35/35 |
| 7/9 offering-configs | `remix test … offering-configs-page.test.tsx …offering-configs.test.ts` | — | 39/39 |
| 8/9 Client Lab grid | `remix test … client/controller.test.ts`, `client/grid-page.test.ts` | direct-tree helpers could not see props → 4 fail | 18/18 |
| Mobile cards (all grids) | `remix test --type e2e --project chromium admin-grids-responsive.test.e2e.ts` | 5 fail (missing rows / chatlog fixtures) | 11/11 |
| SSR contract pins | `remix test … {webhook-requests,appointments,appointments-new,offerings}` | webhook GET renders empty state → moved to seeded test | 105/105 |

One test-side correction in step 3 was a genuine assertion conflict, not a
regression: `appointments-new` asserts the string "Meine Termine" occurs exactly
once (shell-nesting guard); the new caption was renamed "Terminliste" so the
guard keeps its meaning. Step 8 required making the direct-tree test helpers in
`client/grid-page.test.ts` prop-aware (component props and nested map arrays),
because the page now delegates content to the primitives — assertions unchanged.

## Test specification (what is guaranteed)

| # | Guarantee | Test | Type | Result |
|---|---|---|---|---|
| 1 | No component outside `app/ui/grid/` hand-rolls `aria-sort`/sortable-th markup | `app/ui/grid/grid-contract.test.ts` | fitness (source scan) | PASS |
| 2 | Every exemption path exists in the scan (no dead exemption) | same | fitness | PASS |
| 3 | report1 keeps `aria-sort`, 6 scoped headers, cell labels, filter hooks | `verwaltung/report1-index.test.ts` | SSR | PASS |
| 4 | webhook-requests keeps default-sort announcement, caption, 7 scoped headers | `admin/webhook-requests/document.test.ts` | SSR | PASS |
| 5 | appointments-new keeps sort state and the once-only body marker | `appointments-new/controller.test.ts` | SSR | PASS |
| 6 | verwaltung appointments/offerings announce the active sort | `verwaltung/{appointments,offerings}-index.test.ts` | SSR | PASS |
| 7 | messages keeps search state, aria-hidden arrows and the icon empty state | `admin/admin-messages.test.ts` | SSR | PASS |
| 8 | offering-configs keeps its exact caption and sort announcement | `ui/admin-offering-configs-page.test.tsx` | SSR | PASS |
| 9 | Client Lab keeps panel-preserving hrefs across sort/status/pagination | `client/grid-page.test.ts` | unit tree | PASS |
| 10 | Nine stacked grids switch to cards at 390px (header hidden, compact cells) | `admin/admin-grids-responsive.test.e2e.ts` | e2e | PASS (344/344 full e2e, both projects) |

## Full-suite verification (GREEN)

- `npm run test:server` → **2540 pass / 0 fail**, 1 skipped, 1 todo
  (228 files / 396 suites / 2542 tests, ~224 s).
- `npm run test:browser` → **1326 pass / 0 fail** (84 files / 136 suites, ~95 s).
- `npm run test:e2e` → **344 pass / 0 fail** (64 files / 68 suites,
  Chromium + Firefox, ~962 s).
- `npm run typecheck` → clean after each step.
- Lint / format / knip → run before hand-off.

## Coverage and known gaps

- **Uploads grid exemption (documented in the fitness test).** The admin
  uploads grid is a dense, bounded-viewport selection grid with its own
  `uploads-grid-css.ts` (sticky header, 1px rows, hidden narrow-screen columns,
  bulk-selection toolbar). Moving its headers onto `SortHeader` would restyle
  it; that is a deliberate visual-design decision, not a sort-contract bug. It
  keeps its explicit aria-sort wiring and is the only exemption.
- **Chatlog** is not a DB-backed grid (Mastra thread fixtures) and has its own
  mobile/detail e2e; it has no sortable headers and is outside this contract.
- **Page decomposition** of `admin-lists-page.tsx` (and the lists view/client
  modules) remains open; WP1 changed the header/skeleton/empty-state layer only.
- The mobile-card cases seed and clean their own rows by marker prefix; the
  report1 case uses two users because the report groups by user.

## Merge evidence (checkpoint commits on `main`)

- RED: `391747f` — test: add grid-contract fitness test (RED)
- Per grid: `8395656`, `5cd1954`, `ece86d7`, `dbf4a0b`, `dada581`, `5dbfb42`,
  `51ea68a`, `a66f052` (1/9 … 8/9)
- `2a2ad20` — test: extend mobile-card coverage to every stacked grid
- `3e1366c` — test: make client-grid direct-tree assertions prop-aware

If squashed, preserve this RED/GREEN summary and the full-suite numbers in the
squash body or PR description.
