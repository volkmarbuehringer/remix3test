# Responsive Layout, Hover Reveal, and Row Actions

Consolidated from: `admin-grid-responsive-panels.md`, `floating-row-actions.md`, `hover-reveal.md`, `responsive-show-hide.md`. Each section keeps the original app seams and traps; vendor API detail stays in the installed guides and package READMEs.

## Responsive admin grids and the two-column edit panel

**Extracted:** 2026-10-08  
**Context:** The `/verwaltung` appointments, resources and offering-configs grids.

Three of five grids had no mobile layout (dates and row actions scrolled off the
right edge), and opening the inline edit/create panel clipped the grid columns even
on a 1440px desktop because the fixed table `min-width` exceeded the space left by
the panel.

### 1. Every app grid needs `mobileCards` plus `data-label`

`table.wrap` alone keeps `table` at its fixed `min-width: 840px`, so on a phone the
table overflows horizontally and the right-hand columns (Datum, Zeit, Aktionen) are
unreachable. `table.mobileCards` is the opt-in fix: below 768px it hides `thead` and
turns each row into a card whose cells are labelled from `attr(data-label)`.

Two requirements that are easy to miss:

- Apply it to the **container**: `<div mix={[table.wrap, table.mobileCards]}>`.
- Put `data-label` on **every** `<td>`, including the actions cell, or that cell
  renders an unlabelled value:

```tsx
<td mix={table.td} data-label="Datum" title={...}>...</td>
<td mix={table.actionCell} data-label="Aktionen">...</td>
```

`admin-offerings-page.tsx` and `admin-report1-page.tsx` already did this;
`admin-appointments-page.tsx`, `admin-resources-page.tsx` and
`admin-offering-configs-page.tsx` did not. `/admin/messages` was the worst case: a
fixed 840px table on a phone hid both the timestamp and the row actions behind a
horizontal scroll.

### 2. Two-column edit panels clip the grid

The panel layout is `table.twoColumn` = `minmax(0, 1fr) 340px` inside `table.page`,
which caps at `maxWidth: 1000px`. The grid column is therefore
`1000 - 340 - 20 = 640px`, but `table.table` sets `minWidth: 840px`, so `table.wrap`
scrolls and the `Aktionen` column disappears.

Fix (all three, in `app/ui/mixins/admin-table.ts`):

- `pageWide: css({ maxWidth: "none" })` — use it instead of `table.page` in the panel
  branch, so the grid gets the full layout width.
- Narrow the panel to 340px with a 20px gap, and stack it under the grid below
  1100px: `@media (max-width: 1100px) { gridTemplateColumns: "1fr" }`.
- `twoColumnGrid` lowers the table floor while the panel is open:

```ts
twoColumnGrid: css({
  "@media (min-width: 1101px)": {
    "& table": { minWidth: "640px !important" },
  },
}),
```

The `!important` and the media query are both load-bearing:

- Without `!important` the rule can lose to `table` `min-width`: every `css()` class
  shares the `rmx` layer, where specificity decides before source order and the
  vendor cell/table rule may be more specific or land later
  (see `references/remix3-css-and-layout/cascade-layer-overrides.md`).
- Without `@media (min-width: 1101px)` it fights `mobileCards`, which sets
  `min-width: 0 !important` below 768px; two `!important` declarations then resolve by
  specificity, then source order, and the mobile card layout can lose.

Apply the class to the grid section only when a panel shares the row:
`mix={[table.minWidth0, hasFormPanel ? table.twoColumnGrid : undefined]}`.

### 3. Sidebar-shell grids: the 640px floor still clips

The 640px `twoColumnGrid` floor above was measured in the plain `/verwaltung`
layout, where `pageWide` gets the full 1000px page width. `createSidebarLayout`
(the `/admin/*` grids) has a narrower content column: at 1440px the sidebar
(220px), shell gap (20px) and `pageStyle` max-width (1200px) leave ~908px, so
the panel row gives the grid `908 - 340 - 20 = 548px`. A 640px table floor still
overflows and pushes the `Aktionen` column behind the horizontal scrollbar —
the row buttons are effectively invisible while editing.

Fix (verified on `/admin/users`):

- Keep `pageWide` for the panel row, but **drop `table.twoColumnGrid`** in the
  sidebar shell; its 640px floor is still too wide.
- In panel mode render only the columns needed to choose a row (identity, role,
  status, actions) and omit ID/created — the panel repeats those values.
- Give that focused table a page-local floor:
  `css({ minWidth: '480px !important' })` (the `!important` is required for the
  layer reason above).
- When the panel closes, restore the full column set.

Measured at 1440px with `/admin/users?editing=2`: grid wrapper 548px, table
536px, `wrap.scrollWidth === wrap.clientWidth`, `Aktionen` fully inside.

### 4. Short result sets: don't grow the row region

`dataGridWrap` is `flex: 1 1 auto`, so in the sidebar shell's full-height list
view it expands to fill the page. With four rows that leaves a tall empty
bordered panel under the table. Use a page-local wrapper instead:

```ts
css({ flex: '0 1 auto', minHeight: 0, overflowY: 'auto', scrollbarGutter: 'stable' })
```

The table stays at content height while it fits and shrinks into an internal
scroller only when rows exceed the remaining height, so the pagination stays
pinned. Measured on `/admin/users` with four rows: wrap and table both 253px
(no empty panel); the page scroller was 918px.

On a bounded grid that also opts into `mobileCards` (`/admin/messages`), the
`dataGridWrap` mixin still sets `flex: 1 1 auto` and so keeps a short nested
scroller on phones even after the table becomes cards. Add a page-local media
override:

```ts
const gridWrapStyle = css({
  '@media (max-width: 768px)': { flex: '0 0 auto', overflowY: 'visible' },
})
```

The wrap then measures content-height, the page scroller owns the scroll, and
`wrap.scrollHeight === wrap.clientHeight`. The `overflowY` override is not
strictly load-bearing because `flex: 0 0 auto` already removes the fixed height,
but it documents that this region must not clip; `table.wrap` keeps `overflowX:
auto` for the desktop floor.

### 5. Stacked layout: put the opened panel first

Below 1100px the panel stacks under the grid. `PageScrollReset` returns the
page scroller to the top after a frame navigation, so opening `?editing=<id>`
from a row leaves the editor off-screen. Add `order: -1` at
`@media (max-width: 1100px)` on the panel wrapper (or on its grid item) so the
panel the user just opened is the first thing in view. This trades strict
DOM/visual order on phones for a visible editor; the grid stays reachable
below.

### 6. Nested cell content inside `mobileCards`

`table.mobileCards` turns each `td` into a `justify-content: space-between` flex
row. A two-line cell built from `table.cellStack` + `cellTitle`/`cellMeta` is a
second flex item; without `min-width: 0` on the stack its no-wrap lines size to
max-content, the card grows past the viewport, and the
`noHorizontalScroll: ['[data-grid-scroll]']` route-matrix assertion fails.

Apply a page-local stack/line pair:

```ts
const descriptionStackStyle = css({
  minWidth: 0,
  '@media (max-width: 768px)': {
    flex: '1 1 auto',
    alignItems: 'flex-end',
    textAlign: 'right',
  },
})
const descriptionLineStyle = css({ maxWidth: '100%' })
```

`max-width: 100%` on each line is also load-bearing: `align-items: flex-end`
stops cross-axis stretch, so the lines stay max-content until they are capped.

Two layout notes measured on `/verwaltung/resources` at 390px:

- Since the 2026-11-19 §04 audit the card cell's contested declarations are
  `!important` and the cell carries `min-width: 0` (see
  `cascade-layer-overrides.md`), so `white-space: normal` / `overflow: visible` /
  `text-overflow: clip` now apply. The two-line stack still needs its own
  `min-width: 0` + per-line `max-width: 100%`: each line is `nowrap`, so as a
  flex item it sizes to max-content and would overflow the cell that no longer
  clips.
- When the second line is optional (a nullable `capabilities` text), render an
  empty span with `min-height: 1.2em` instead of omitting it; otherwise row
  heights alternate between one and two lines.

Verify with `wrap.scrollWidth === wrap.clientWidth` at 390px, then run
`PLAYWRIGHT_MOBILE=1 … app/actions/mobile-route-matrix.test.e2e.ts`.

### Verification

Measure, do not eyeball: at ~1440px with the panel open,
`wrap.scrollWidth === wrap.clientWidth` (no horizontal overflow) and the `Aktionen`
header is visible. At 390px, `getComputedStyle(thead).display === "none"` and every
`td[data-label]` is present.

For the sidebar-shell variant, also measure the focused table at 1440px
(`/admin/users?editing=2`): wrapper ~548px, table ~536px, no horizontal
overflow. In list view with a short page, assert the wrap height matches the
table height instead of the 918px page scroller.

### Related

- `references/remix3-css-and-layout/cascade-layer-overrides.md` — why the card/`min-width` overrides need
  `!important`, and the parent→child layer contest
- `references/remix3-css-and-layout/layout-scroll.md` — the `dataGrid*` fill chain and
  `flex: 1 1 auto`
- `remix3 § Data > Data-Table Grids & Writes` — the data layer behind these grids

## Floating row actions for wide admin grids

**Extracted:** 2026-10-28  
**Context:** Admin and Verwaltung data grids in this app (`/admin/lists`, `/admin/users`, `/admin/chatlog`, `/admin/clients`, `/verwaltung/appointments`, `/verwaltung/offerings`, `/verwaltung/resources`, `/verwaltung/offering-configs`). Shared implementation: `app/ui/mixins/admin-table.ts` (`floatingActions*`, `floatingRowReveal`, `floatingTrailingFade`) plus `app/ui/admin-row-actions-overlay.browser.tsx`. Reveal mechanics: `responsive-layout.md`; list-sidebar variant: `app/ui/lists-layout.tsx`.

**Updated:** 2026-11-23

### Problem

A 6–7 column admin grid inside the ~896px content column pushes the Aktionen column behind a horizontal scrollbar, or wastes 80–120px on it. The current treatment reserves a narrow kebab gutter and reveals the joined `table.actionGroup` to its left when the kebab or overlay is hovered, or when keyboard focus enters the row. The kebab stays visible, pins the overlay open on click, and moves focus into the actions.

Do **not** collapse the kebab gutter to zero width. A zero-width action column makes the persistent trigger float directly over the trailing date/count cell — visibly detached and overlapping data in `/admin/lists` and `/admin/clients`. Reserve 44px for the kebab; the action overlay still reclaims the rest of the old action column by covering the previous cell.

Copying that to every grid is wrong:

- the action buttons are still one hover/click away — a persistent kebab helps discovery but does not make every action immediately visible,
- it covers the last data cell, which must then be redundant (a timestamp, or something the edit panel repeats),
- grids with one action (messages), bulk selection (uploads), or blocked self-actions (users) carry their own affordance and may not overflow.

Adopt per grid when the table has width pressure or the product wants one consistent row-action interaction, and the covered cell is disposable; keep the visible group (`table.actionGroup` / `actionSeg`) everywhere else.

### Contract

```tsx
<col mix={[pageBaseWidth, table.floatingActionsCol]} />
<th scope="col" aria-label="Aktionen" mix={[table.th, table.floatingActionsHeader]}>
  <span mix={table.floatingActionsHeaderText}>Aktionen</span>
</th>
<tr mix={[table.row, table.floatingRowReveal, table.floatingTrailingFade]}>
  <td mix={table.td} data-floating-trailing>…</td>
  <td mix={[table.actionCell, table.floatingActionCell]}>
    <button
      type="button"
      data-row-actions-trigger
      aria-expanded="false"
      aria-controls={`row-actions-${row.id}`}
      aria-label={`Weitere Aktionen für ${row.name}`}
      mix={table.floatingActionsTrigger}
    >⋮</button>
    <div
      id={`row-actions-${row.id}`}
      mix={[table.actionGroup, table.floatingActions]}
      role="group"
      aria-label="Zeilenaktionen"
      data-row-actions
    >…</div>
  </td>
</tr>
```

- Overlay only under `@media (min-width: 1200px) and (hover: hover)`; at every other width the same markup renders in flow. The page must supply the fallback (card layout or the visible column) — never hide the cluster without one.
- Reserve exactly `44px !important` for the column, header and action cell. This is a kebab footprint, not a zero-width gutter. The overlay action group sits `right: calc(30px + 8px)`: 8px inset + the 30px trigger, with no hover dead zone. Keep the trigger at `right: theme.space.sm`.
- Mount one `AdminRowActionsOverlay` client entry per page. Its delegated controller toggles `data-row-actions-open` on the row, sets `aria-expanded`, focuses the first action, closes on Escape/outside pointerdown, and restores focus to the kebab. `floatingRowReveal` must reveal on trigger/overlay hover, `:has(:focus-visible)`, **and** `[data-row-actions-open]`.
- Fade the trailing cell (`data-floating-trailing`) on kebab/overlay hover, focus, or pinned-open state so digits/badges do not peek out beside the buttons. Tag only the cell the cluster actually covers (users swaps it between `Erstellt` and `Status` when the edit panel opens; lists tags `Elemente` in the focused layout).
- Keep the header `aria-label`; hide the visible label span above the breakpoint. A page that never shows the column (cards below the breakpoint) omits the span.
- Blocked actions stay focusable via the vendor behavior mixin: `buttonBehavior({ disabled: blocked, focusableWhenDisabled: true })` plus `type={blocked ? 'button' : 'submit'}`, never native `disabled`. The mixin emits `aria-disabled="true"` + `data-disabled`, and its capture-phase guards keep the blocked button from submitting. The hover-hidden cluster is only revealed by `:has(:focus-visible)`; native `disabled` drops the control from the tab order, so its reason becomes unreachable. Seam and test recipe: `remix3-rendering-ui/first-party-ui-blocks.md` §"Focusable-disabled buttons and button-like rows".
- Below the breakpoint hide the kebab (`display: none`) and let the normal action column render in flow. Do not keep the trigger visible beside the already-visible action group.

### Pitfalls (observed 2026-10-28; extended 2026-11-23)

1. **A breakpoint constant used as a `css()` key must include `@media `.** With `const m = '(min-width: 1200px) and (hover: hover)'` and `css({ [m]: { … } })` the rules silently do nothing — the cluster stayed visible at 1440px and every e2e opacity assertion failed. Store the full query (`'@media (min-width: 1200px) and (hover: hover)'`) or write the key inline.
2. **`innerText` reflects `text-transform: uppercase`.** Admin `table.th` uppercases labels, so `header.innerText.includes('Aktionen')` is false even when the label is visible. Compare case-insensitively; `textContent` sees hidden labels too, so it cannot prove visibility.
3. **`CSS.escape` is browser-only.** A Playwright test that builds `[data-row-id="…"]` in Node cannot call it; escape `"` and `\` with a small helper.
4. `:focus-within` pins the cluster open after a pointer click; gate on `:has(:focus-visible)` (see `responsive-layout.md`).
5. **Playwright cannot click the hidden cluster on its own.** Hover the kebab first; hovering only the row must leave the cluster at `opacity: 0; pointer-events: none`. The pre-click hit test is documented in `remix3 § Tooling > Testing`→ `references/remix3-testing/browser-test-authoring.md`.
6. **Zero-width action columns break the persistent-trigger variant.** The kebab is absolutely positioned inside the action cell; with a zero-width cell it lands over the last data column instead of in its own gutter. Keep the 44px column and assert its width, not `≤1px`.
7. **Hydration-gap clicks are silent no-ops.** The trigger is server-rendered but its delegated controller attaches after hydration. Expose a `data-admin-row-actions-ready` marker and wait for it in E2E before clicking the kebab.

### Measured fit (2026-11-21)

The persistent-kebab variant is active on `/admin/lists`, `/admin/users`, `/admin/chatlog`, `/admin/clients`, `/verwaltung/appointments`, `/verwaltung/offerings`, `/verwaltung/resources`, and `/verwaltung/offering-configs`. The clients grid was migrated from a 120px visible action column to the 44px kebab gutter; its date column no longer runs under the trigger. Clients already fit at 1440px, so this migration was for interaction consistency rather than overflow. The Verwaltung grids adopted the same interaction for consistency; offerings keeps configuration/edit/delete in the overlay cluster while its right-click menu remains available.

### How to verify

At 1440×900 with a seeded row:

- action `<th>`/cell width is ~44px, header `innerText` (lowercased) has no "aktionen";
- kebab trigger is visible with a clickable width/height and starts `aria-expanded="false"`;
- cluster stays at opacity 0 on row hover;
- cluster goes 0 → 1 when the kebab is hovered, `pointer-events: auto` when revealed;
- cluster remains visible while moving from the kebab into it;
- `[data-floating-trailing]` computed opacity 0 while the kebab/overlay is hovered;
- clicking the kebab sets `aria-expanded="true"`, pins the cluster after the pointer leaves, and focuses its first action; Escape restores focus to the kebab;
- no horizontal overflow (`wrap.scrollWidth - wrap.clientWidth ≤ 1`).

At 1100×900 (below the breakpoint): kebab `display: none`, header label visible, cluster opacity 1.

Keyboard: focus the row's edit link, press Tab — the blocked action must receive focus (`aria-disabled="true"`) and reveal the cluster.

Coverage: `app/actions/admin/admin-grid-floating-actions.test.e2e.ts` (users/chatlog/clients), `app/actions/admin/lists/lists-ux.test.e2e.ts` (lists + focused grid), and `app/actions/verwaltung/grid-floating-actions.test.e2e.ts` (all four Verwaltung grids), plus browser tests for the shared context menus.

## remix3 CSS: hover reveal of child/nested elements

**Source:** `remix3-css-hover-reveal`  
**Extracted:** 2026-08-24  
**Revalidated:** 2026-11-19 against source `9e4da4d3` (`@remix-run/component` 1.3.0).

**Revised:** 2026-11-23 — row action overlays are trigger-gated on the kebab across all admin/Verwaltung grids and `/lists` item rows. Guide 04 §"Styling with css and dynamic style values" gained the per-style `@layer rmx.*` paragraph at #12352; the reveal mechanics below are unchanged, and the app's hover reveals are exercised by `app/actions/admin/admin-grid-floating-actions.test.e2e.ts` and `app/actions/lists/lists-row-toolbar.test.e2e.ts` on the current pin.

### Current behavior

`css()` emits nested parent→child rules verbatim and the browser applies them inside the adopted `@layer rmx` stylesheet, where the nested selector competes on specificity and insertion order. `&:hover > *`, `&:hover > [data-row-action]`, and `&:hover [data-row-action]` all match (verified in Chromium + Firefox); complex child selectors (`& > form > button`, `& > a`) also work, so per-button group styling can live on the container.

The pre-fix fallback — a `clientEntry` toggling inline `style.opacity` because these selectors emitted nothing — is gone. Do not reintroduce it on current builds.

### Preferred solution: trigger-gated reveal

Gate pointer reveal on the explicit kebab trigger or the overlay itself, not the
whole row. Keep **`:focus-visible`** (not `:focus-within`) for keyboard focus,
and add a row-level open marker for a click-pinned overlay:

```ts
const rowStyle = css({
  position: 'relative',
  '&:has([data-row-actions-trigger]:hover, [data-row-actions]:hover) [data-row-actions]': {
    opacity: '1 !important',
    pointerEvents: 'auto !important',
  },
  // Descendant keyboard focus (action buttons, checkboxes) — `:focus-visible`
  // on the row itself does not match a focused child.
  '&:has(:focus-visible) [data-row-actions]': {
    opacity: '1 !important',
    pointerEvents: 'auto !important',
  },
  '&[data-row-actions-open] [data-row-actions]': {
    opacity: '1 !important',
    pointerEvents: 'auto !important',
  },
})

const rowActionsStyle = css({
  position: 'absolute',
  top: '50%',
  // Touch the trigger: no hover dead zone between kebab and cluster.
  right: 'calc(30px + 8px)',
  transform: 'translateY(-50%)',
  display: 'inline-flex',
  opacity: 0,
  pointerEvents: 'none',
  // No opacity transition: see the reorder note below.
})
```

For `/lists` item rows the same shape uses
`[data-item-menu-button]` / `[data-item-actions]` with
`right: calc(36px + 8px)`; the admin and Verwaltung grids use
`[data-row-actions-trigger]` / `[data-row-actions]` with the 30px trigger inset.

- **The overlay must touch the trigger.** A visual gap (e.g. 4px) is a hover
  dead zone: leaving the kebab drops `:hover` before the pointer reaches the
  overlay, so the hidden cluster never receives the pointer. Make the cluster's
  right inset equal the trigger's width + its right inset, or add an invisible
  hover bridge.
- **Select the trigger or the overlay, never the whole row.** As soon as the
  overlay becomes interactive, a row-wide reveal can sit under the pointer and
  steal a click intended for row content. The explicit second selector
  (`[data-row-actions]:hover`) keeps the cluster open while moving from the
  trigger into it.
- **Cascade caveat (`d0a8767a`):** the cluster's own style sets `opacity`/`pointer-events`. All `css()` classes share one `@layer rmx` block, so the parent's nested reveal rule out-specifies the cluster's single-class rule; the app therefore dropped the `!important` boosts from its reveals (keep the nested selector, not a boost) — see `cascade-layer-overrides.md`.
- **`:focus-visible` ≠ `:focus-within` for pointer interactions.** A mouse click focuses the button but does **not** match `:focus-visible`. `:focus-within` therefore pins the cluster open for as long as that button keeps focus.
- **Reorder trap (observed on /lists):** keyed sibling reorders do not always move the clicked row's DOM node. Moving a row *down* leaves the clicked row's node in place (the following row is `insertBefore`-moved), so the clicked ↑/↓ button keeps focus while the row that slid under the stationary cursor used to reveal its own cluster via row `:hover` — two toolbars visible at once. With trigger-gated reveal, the row under the pointer stays passive; keep `:focus-visible` gating so only a keyboard-triggered cluster opens.
- **Remove the opacity transition on the cluster.** When a reorder swaps hover between adjacent rows, a symmetric fade leaves both clusters partially visible for ~120 ms (a "duplicated" toolbar). An instant swap shows exactly one.
- **Restore focus explicitly after a reorder.** Re-inserting the focused row detaches it and blurs the button (focus falls to `<body>`), so re-focus the same ↑/↓ button by item id after the update (`handle.queueTask`); when the move reaches a boundary that button is disabled, fall back to focusing the row. Pointer-restored focus is not `:focus-visible`, so it does not re-open the cluster.
- **Dual-mode menus need one state and one visible surface.** Render the inline touch menu and floating desktop cluster from the same open state. On desktop, hide the inline menu with CSS and reveal the floating cluster through `[data-*-actions-open]`; focus the first floating action. On touch/narrow, focus the first inline menu button. Outside-pointer dismissal must exempt both the menu and the floating cluster.
- No frame-reload re-init is needed — the CSS class survives DOM replacement.
- Keep `pointer-events: none` at rest so clicks reach the row; reveal sets it back to `auto`.
- **Gate destructive actions separately** (e.g. the `data-confirm` prompt the row actions already carry), never by trapping clicks on the cluster with `pointer-events`: the reveal already uses `pointer-events` for hit-testing, so overloading it breaks the reveal and leaves the destructive action without its confirmation gate.

### Why trigger-gated: pointer interception

A row-wide reveal can make an overlay appear under a pointer that is already
over row content. Enabling `pointer-events` at that moment makes the overlay
the click target for the next click intended for the underlying content. This
is most visible when a primary link spans the row, but the same failure applies
to any row action overlay.

Playwright symptom:

```text
<button data-list-rename-btn> ... intercepts pointer events
while clicking [data-list-id="…"] a[href*="load="]
```

Gate reveal on the explicit trigger or the overlay itself. Keep keyboard
discovery with `:has(:focus-visible)`.

E2E helpers must hover the trigger, not the row:

```ts
await page.locator(`[data-list-id="${id}"] [data-list-menu-button]`).hover()
await page.locator(`[data-list-id="${id}"] [data-list-rename-btn]`).click()
```

Add both regression checks:

1. Hover the row and assert the overlay remains at `opacity: 0`.
2. Hover the kebab, then assert the overlay action remains clickable and that
   moving from the trigger into the overlay keeps it visible.

Observed on `/lists` sidebar rows (2026-11-22) and extended to `/lists` item
rows plus every admin/Verwaltung floating row-action grid (2026-11-23).

### App state (2026-11-23)

The delegated `mouseover`/`mouseleave`/`focusin`/`focusout` block has been removed. Current wiring:

- `app/actions/lists/public/lists-view.tsx` — item-row kebab/overlay-hover reveal, `:has(:focus-visible)`, and `[data-item-actions-open]` for click-pinned desktop actions. The kebab is rendered at every width; desktop hides the inline copy and pins the floating cluster.
- `app/actions/lists/public/lists-client.tsx` — `openItemMenuId` drives both surfaces; desktop focus goes to the first floating action, touch/narrow focus goes to the first inline menu button. Outside-pointer dismissal exempts `[data-item-menu]`, `[data-item-actions]`, and `[data-item-menu-button]`.
- `app/actions/lists/public/lists-styles.ts` — item kebab is always visible; floating item actions are desktop-only and touch the kebab; inline menu is hidden on desktop.
- `app/ui/mixins/admin-table.ts` — `floatingRowReveal` is trigger-gated on `[data-row-actions-trigger]:hover`/`[data-row-actions]:hover`; `floatingTrailingFade` uses the same gate (plus focus/open) so the covered trailing cell does not peek out.
- `app/ui/lists-layout.tsx` — sidebar kebab reveal is trigger-gated with the same shape.
- `app/actions/lists/public/lists-row-actions.tsx` is the kebab/inline controller for the sidebar; it is not the CSS reveal itself.

Coverage: `app/actions/admin/admin-grid-floating-actions.test.e2e.ts`,
`app/actions/admin/lists/lists-ux.test.e2e.ts`,
`app/actions/verwaltung/grid-floating-actions.test.e2e.ts`,
`app/actions/lists/lists-row-toolbar.test.e2e.ts`,
`app/actions/lists/lists-compact-layout.test.e2e.ts`.

### Touch and dense rows

- Hover is unreachable on touch. Keep the kebab visible and let it open an
  inline menu; on desktop the same kebab reveals/pins the floating cluster. See
  `remix3 § UI > Client Entries`→ `references/remix3-client-entries/lists-editor.md`.
- Do not add a separate always-visible touch cluster when the kebab is already
  the interaction contract; one state and one visible surface is easier to
  verify and avoids duplicate menus.
- Force-reveal an actively-editing row with a conditional style/class (`opacity: 1; pointerEvents: auto`).

### How to verify

In a browser, assert row hover stays passive and kebab hover reveals the
child's computed opacity:

```ts
let before = await btn.evaluate((el) => getComputedStyle(el).opacity) // "0"
await row.hover()
let rowHover = await btn.evaluate((el) => getComputedStyle(el).opacity) // "0"
await kebab.hover()
let kebabHover = await btn.evaluate((el) => getComputedStyle(el).opacity) // "1"
```

Also move the pointer from the kebab into the overlay and assert it remains
`opacity: 1`; with a gap between trigger and cluster it collapses back to `0`.

For the reorder regression, drive the real pointer path and assert at most one
cluster has `opacity > 0.5`, and if one is visible it belongs to the focused
moved row. A row under the stationary cursor must not reveal with
trigger-gated CSS: `app/actions/lists/lists-row-toolbar.test.e2e.ts` covers both
the pointer ↓ move and a keyboard ↑ move. The test fails with row-hover or
`:focus-within` duplicates and passes with trigger + focus-visible gating.

If a rule still seems missing, inspect the adopted stylesheet/CDP (`CSS.getMatchedStylesForNode`), not `document.styleSheets` — the generated rules live in an adopted sheet and do not show up in the document's `cssRules`.

## Responsive show/hide: one descriptor, width+pointer media, and the 800×400 browser suite

**Extracted:** 2026-11-04  
**Context:** `/lists` compact-layout work (row action cluster/kebab, editor header, global header drawer) found three unrelated-looking hides failing for three different reasons. Code: `app/actions/lists/public/lists-styles.ts`, `app/actions/lists/public/lists-view.tsx`, `app/actions/lists/public/lists-client.tsx`, `app/ui/main-nav.tsx`.

### Problem

- A shared desktop-only `display: none` mixed into a control's base style does nothing, while the same mixin works on the parent.
- A touch-only treatment keyed on `(hover: none)` does not apply in a narrow mouse window.
- A browser component test flips because it runs at 800×400 and its JS fallback keys on rendered geometry instead of input capability.

### 1. Own the base display and the hide in one class

`css()` emits every class into one shared `@layer rmx` block; inside it specificity decides first and insertion order only breaks ties (mechanism: `cascade-layer-overrides.md`). Two single-class `display` rules are still order-sensitive, so a shared hide composes unpredictably with a base style that sets `display`:

```tsx
// The nav hides because navLinksCss registered before desktopOnlyCss…
<nav mix={[navLinksCss, desktopOnlyCss]} />
// …but the login CTA stays visible: navBtnCss registered after it.
<a mix={[navBtnCss, desktopOnlyCss]}>Anmelden</a>
```

Keep the base and the media rule in one descriptor, and wrap inert groups instead of hiding a control through a shared class:

```ts
const navCollapseCss = css({
  display: 'flex',
  alignItems: 'center',
  gap: '0.25rem',
  '@media (max-width: 900px)': { display: 'none' },
})
```

Use `!important` on the contested `display` only when the two-class composition is unavoidable (vendor mixin).

### 2. `(hover: none)` is input capability, not viewport width

A 390×844 mouse window still matches `hover: hover`. The `/lists` row kept its 10rem right gutter for the hover cluster and the label measured **2px**; the touch context at the same width measured 92px. Use the combined query for layout-affecting touch treatment and keep hit-area sizing on pointer capability:

```ts
// lists-styles.ts
'@media (hover: none), (max-width: 900px)': { display: 'none' }        // hover cluster
'@media (hover: none), (max-width: 900px)': { display: 'inline-flex' } // kebab
'@media (hover: none)': { width: '44px', height: '44px' }             // touch hit area

// lists-view.tsx
'@media (hover: none), (max-width: 900px)': { paddingRight: theme.space.md } // gutter
```

Verify both contexts: a narrow mouse window and a touch context (`isMobile`/`hasTouch`). Header drawer (900px), card-header stack, and status-strip scroll are width layout decisions, not capability decisions.

### 3. Component browser tests run at 800×400

In this repo, `*.test.browser.tsx` runs in an 800×400 viewport even though `playwright.config.ts` sets none, so a new `max-width: 900px` rule applies in the browser suite. The `/lists` kebab became rendered at 800, the `offsetParent !== null` focus heuristic focused it, and the row-focus assertions failed. Branch on pointer capability:

```ts
let touchPointer = window.matchMedia('(hover: none)').matches
if (touchPointer && trigger && trigger.offsetParent !== null) { trigger.focus(); return }
row.focus()
```

After a breakpoint change, run the affected browser suite in addition to the e2e geometry test; use `page.setViewportSize` at 390/820/1440 for real-layout assertions.

### Verification

- Geometry e2e: `app/actions/lists/lists-compact-layout.test.e2e.ts` asserts label/composer/status-strip/header width, cluster-vs-kebab visibility, `documentElement.scrollWidth <= innerWidth`, and the notification bell at 390/820/1440.
- Measure with a real server: `getBoundingClientRect()` and `getComputedStyle()`; `renderToString` has no layout.
- Verify layer contests with CDP, not `document.styleSheets` (see `cascade-layer-overrides.md`).

### Related

- `references/remix3-css-and-layout/cascade-layer-overrides.md` — shared `@layer rmx` mechanism and the `!important`/specificity escapes.
- `references/remix3-css-and-layout/responsive-layout.md` — hover/focus reveal selectors.
- `references/remix3-client-entries/lists-editor.md` — `/lists` row/menu/focus specifics updated by this delta.
- `remix3 § Tooling > Testing`→ `references/remix3-testing/browser-test-authoring.md` — media branches depend on the Playwright viewport.

## When to Use

- A wide admin table's actions column overflows or costs too much width.
- You are adopting `table.floatingActions*` in a new grid.
- You want a discoverable persistent kebab without giving up the hover-revealed action group.
- A `css()` media override in this app silently does nothing (check the key prefix first).
