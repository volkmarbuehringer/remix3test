# Viewport Layout and Scroll Chains

Consolidated from: `full-height-sidebar-shell.md`, `plain-layout-bounded-grid.md`, `bounded-scroll-flexchain.md`, `content-sized-flex-panel.md`, `nested-scroller-navigation-reset.md`. Each section keeps the original app seams and traps; vendor API detail stays in the installed guides and package READMEs.

## Full-Height Pages Inside the Remix 3 Sidebar Shell

**Source:** `remix3-full-height-page-in-sidebar-shell`  
**Extracted:** 2026-08-01  
**Context:** Chat/agent pages rendered via `createSidebarLayout` (e.g. `/admin/workflowagent2`) showed a permanent ~10% vertical scrollbar at load and the input bar sat below the fold.

### Problem

A page inside the admin sidebar shell (via `renderAdminPage` / `createSidebarLayout`) that sets `height: 100vh` overflows its container. `100vh` is the *viewport* height, but the visible box is `viewport − MainNav − footer − breadcrumbs − shell padding`. The chat page is exactly as tall as the stacked chrome, so the shared `pageStyle` scroll container (`app/ui/layout.tsx`) always shows a scrollbar.

It cannot be fixed by changing only the page. Remix 3 `Frame` splices content inline with **no wrapper element**, so the page is a direct child of the shared `pageStyle` scroll container. Without height-constraining the shell itself, `flex: 1; min-height: 0` on the page has nothing definite to fill — an earlier fix attempt that only changed the page never worked.

### Solution

Constrain the shell height for target pages via a config-gated full-height mode on `createSidebarLayout`. Do NOT change the shared shell styles globally: `shellStyle`/`contentStyle` are reused by the lists and appointment layouts, and a blanket `height: 100%` breaks the sticky sidebar on tall pages (its containing block shrinks to one viewport, so the sidebar stops sticking after one screen).

```ts
// app/ui/sidebar-layout.tsx
fullHeightTargets?: string[] // pathname prefixes that should fill the available height

// when the request pathname matches a target, add:
//   shellStyle   → height: 100%; grid-template-rows: minmax(0, 1fr)
//   contentStyle → height: 100%
```

```ts
// app/ui/admin-layout.tsx — register the chat pages
fullHeightTargets: [
  routes.admin.agentEvents.index.href(),
  routes.admin.workflowAgent.index.href(),
  routes.admin.supportAgent.index.href(),
],
```

The page then fills the remaining height as a flex child of `contentStyle`:

```ts
// app/ui/<agent>-page.tsx
const pageStyle = css({
  display: 'flex',
  flexDirection: 'column',
  flex: 1,          // NOT height: 100vh
  minHeight: 0,
  overflow: 'hidden',
})
```

**Standalone exception:** a page rendered directly inside the plain `Layout` — not the sidebar shell (e.g. the customer chat at `/chat`) — has a definite-height scroll container as its parent, so `height: 100%` works there and it must NOT be registered in `fullHeightTargets`.

**Verify, don't assume:** a change marked complete in OpenSpec does not mean the code landed — grep the actual files for the old `height: '100vh'` pattern before trusting it.

## Bounding a Plain-Layout Data Grid (no page scrollbar)

**Source:** `remix3-plain-layout-bounded-grid`  
**Extracted:** 2026-10-09  
**Context:** `/verwaltung` appointments/offerings/resources/offering-configs grids render in the top-level `Layout` (NOT `createSidebarLayout`). A default 15-row page overflowed the shared `pageStyle` scroll container by ~150px at a 900px viewport, so the page always showed a scrollbar and the title/filters/table header scrolled away with the rows.

### Problem

The top-level `Layout` (`app/ui/layout.tsx`) already ships a bounded chain: `main { flex: 1; overflow: hidden }` → `pageStyle { flex: 1; overflow-y: auto }`. `body` is `min-height: 100vh` and `<html>` sets `overflow-y: scroll`, but the **document does not scroll** — `pageStyle` (`main > div`) is the scroll container (`documentElement.scrollHeight === clientHeight`; `pageStyle.scrollHeight` is the one that overflows).

A page cannot fix this by putting `height: 100%` or `flex: 1` on its own `<section>`: `pageStyle` also holds a **sibling above the section** — the Verwaltung tab nav (`app/ui/verwaltung-nav.tsx`) — so `height: 100%` on the section overflows by exactly the nav's height. The existing sidebar-shell `fullHeightTargets` mode does not apply (this is the plain `Layout`, which also renders frame fragments for agent panels).

### Solution

Add a **route-scoped** `fullHeight` option to the render helper; never change the shared shell. For the plain Layout the wrapper must include the tab nav so the section becomes the flex remainder:

```ts
// app/ui/verwaltung-layout.tsx
const fullHeightShellStyle = css({
  height: '100%',        // resolves against pageStyle's content box, not 100vh
  minHeight: 0,
  display: 'flex',
  flexDirection: 'column',
  '& > section': { flex: 1, minHeight: 0 }, // non-hover child combinator DOES emit
})

// full-document path only; the isFrame branch keeps the host layout
if (fullHeight) {
  return render(
    <Layout title={title}>
      <div mix={fullHeightShellStyle}>
        <VerwaltungNav />
        {content}
      </div>
    </Layout>,
    init,
  )
}
```

Controllers pass `fullHeight: !data.editRow && !data.creating` so the two-column edit/create layout keeps normal page scrolling.

Carry the fill down to the row region with `flex: 1 1 auto` — **not** `flex: 1`:

```ts
// app/ui/mixins/verwaltung-grid.ts
export const verwaltungGridFill = css({ flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column' })
export const verwaltungGridWrap = css({ flex: '1 1 auto', minHeight: 0, overflowY: 'auto' })
```

`1 1 auto` is the safety property: the same classes are also applied when there is **no** bounded shell (a frame fragment loaded into an agent panel), where a content-sized ancestor + `flex-basis: 0` + `min-height: 0` collapses the grid to zero height (see `layout-scroll.md`). Auto basis keeps it content-sized there and filling only when bounded.

Density goes on the table wrapper, desktop-scoped, with `!important` because it competes with the shared cell mixins' own class rules inside the `rmx` layer; the nested `& thead th`/`& tbody td` selectors are more specific than a single class, but `!important` keeps the density override deterministic across vendor rule changes (see `cascade-layer-overrides.md`):

```ts
export const verwaltungGridDensity = css({
  '@media (min-width: 769px)': {
    '& thead th': { position: 'sticky', top: 0, zIndex: 1, padding: `${theme.space.xs} ${theme.space.md} !important` },
    '& tbody td': { padding: `${theme.space.xs} ${theme.space.md} !important` },
  },
})
```

Measured at 1280×900 with 15 rows: row height 47→39px, header 35→27px, `pageStyle.scrollHeight === clientHeight`, and the table wrapper `scrollHeight === clientHeight` (no scrollbar anywhere). The page never scrolls at any height; below ~865px viewport only the row region scrolls while chrome stays pinned.

### Verify by measurement

Temporarily boot the real grid in an e2e (`t.serve(await createTestServer((r) => router.fetch(r)))`, seed 15 rows, admin cookie), `page.setViewportSize`, then `page.evaluate` the boxes:

```js
let pageEl = document.querySelector('main > div')
return { pageScroll: pageEl.scrollHeight, pageClient: pageEl.clientHeight,
         wrapScroll: wrap.scrollHeight, wrapClient: wrap.clientHeight,
         rowHeight: row.getBoundingClientRect().height }
```

`pageScroll === pageClient` is the "page never scrolls" assertion. Delete the harness afterwards.

### Sidebar-shell variant (admin grids)

`createSidebarLayout` also accepts a **per-render** `fullHeight` override — `renderAdminPage(render, activeItem, content, { fullHeight })` — which wins over the path-based `fullHeightTargets`. The `/admin` grids use it to bound themselves only in list view (`fullHeight: !(editRow || creating)`), so the two-column edit/create panel keeps normal document scrolling. The fill chain is the same `dataGridFill`/`dataGridWrap` pair (`app/ui/mixins/data-grid.ts`, re-exported as the `verwaltungGrid*` aliases) and the row region is marked `data-grid-scroll` for the navigation reset (see `layout-scroll.md`). Intermediate wrappers (e.g. the clients `#client-grid-section` → `#client-grid-content`) each need the fill class, or the row region never gets a definite height.

## Viewport-Bounded Scroll Regions: flex chain & the block-clip gotcha

**Source:** `remix3-bounded-scroll-flexchain`  
**Extracted:** 2026-09-02  
**Context:** Remix 3 `/lists` editor — a custom layout (not the sidebar-shell factory) rendered inside the top-level `Layout`. After bounding the shell to the viewport, a 25-item element list stopped scrolling, a 5-item list pushed rows below the fold, and the sidebar clipped its list.

### Problem
Once a Remix 3 page's shell is bounded to the available height (`height: 100%` on the page grid + `grid-template-rows: minmax(0, 1fr)`), nested flex containers need `min-height: 0` so children can shrink below their content. The silent failure: a **`display: block` wrapper with `overflow: hidden` clips a `flex: 1` child instead of letting it scroll**. The child keeps its content height and the block wrapper clips it at the wrapper's height (forced by the bounded parent), so later rows are unreachable even though `overflow-y: auto` is set on the child. Symptoms: "a 25-item list stopped scrolling", "I can only see 4/23 elements", "the sidebar page size looks too small".

### Solution
Make every level shrinkable and give the real scroll region `flex: 1; min-height: 0; overflow-y: auto`. The wrapper visually containing the scroll child must be `display: flex; flex-direction: column; min-height: 0` — NOT a bare `display: block; overflow: hidden`.

```
shell    height:100%; grid-template-rows:minmax(0,1fr)
  section display:flex; flex-direction:column; min-height:0
    card  flex:1; min-height:0; overflow:hidden; display:flex; flex-direction:column
      body flex:1; min-height:0; display:flex; flex-direction:column
        wrapper flex:1; min-height:0; overflow:hidden; display:flex; flex-direction:column  <- MUST be flex column
          list   flex:1; min-height:0; overflow-y:auto; display:flex; flex-direction:column
```

Sidebar, when the full-height shell also bounds the aside:
```
aside  display:flex; flex-direction:column; min-height:0; overflow:hidden
  nav  flex:1; min-height:0; overflow-y:auto
```
Keep the header (and search, if desired) outside `nav` so it stays fixed while the list scrolls.

### Scrollbar styling
Use standard properties — `scrollbarWidth: 'thin'`, `scrollbarColor: '<thumb> <track>'` (with theme tokens) — because the remix-ui `css()` runtime emits nested `&::-webkit-scrollbar` rules that **Firefox ignores**, leaving the list without a scrollbar. Note: scoping with `@supports not selector(::-webkit-scrollbar)` does **not** work, since Firefox reports `CSS.supports('selector(::-webkit-scrollbar)')` as `true`.

### `flex: 1` is basis `0%` since remix #12121

`css({ flex: 1 })` emits the real `flex: 1 1 0%` shorthand (`flexGrow: 1; flexShrink: 1; flexBasis: 0%`); before #12121 it emitted `flex: 1px` (basis `1px`), which masked the collapse. In an ancestor whose height is auto (`min-height: 100vh`, not `height`), a percentage basis resolves to **content**, so a `shell > main > page` fill chain grows with its content instead of staying viewport-bounded — the page scroller reports `scrollHeight - clientHeight === 0`, inner grids stop scrolling, and mobile "the page should scroll" e2e guards fail.

Use a **definite** zero basis for viewport-fill chains:

```ts
flex: '1 1 0' // basis 0 (length), not flex: 1 (basis 0%)
```

Keep `flex: '1 1 auto'` for content-sized columns (`dataGridFill`, content-sized panels) where the basis must follow content. The admin shell (`app/ui/layout.tsx` `shellCss`/`mainStyle`/`pageStyle`) uses `1 1 0` for this reason; see `layout-scroll.md` and `layout-scroll.md`.

The same basis-0 reading collapses a leaf text `<span>` when it moves from a row child (where `flex: 1` means width) into a column wrapper (where it means height): drop `flex: 1` or use `flex: '1 1 auto'`. Detect it by asserting `getBoundingClientRect().height > 10`, not Playwright `isVisible()` / count.

Vendor `css()` numeric conventions are documented in `node_modules/remix/src/component/README.md` ("Styling"): numbers become `px` except for zero, unitless properties, and custom properties; vendor-prefixed and shorthand properties follow their grammar (so `WebkitLineClamp: 3` and `animation: 2` are unitless). Use strings for times/angles (`'200ms'`, `'45deg'`).

## Content-Sized Flex Panel Collapse (flex-basis: 0 children)

**Source:** `remix3-content-sized-flex-panel`  
**Extracted:** 2026-09-03  
**Context:** Remix 3 `/lists` editor (custom layout rendered in the top-level `Layout`). Converting a full-height editor card into a content-sized, vertically centered one made the card collapse to just its header — the body and element list vanished and the page looked "destroyed" (the card rendered ~40px tall).

### Problem
A flex-column container whose children use `flex: 1` (= `flex: 1 1 0%`, i.e. **flex-basis: 0%**) only has height because something stretches it. When the container itself is `flex: 1` against a bounded parent, `flex-grow` stretches it and the `flex: 1` children fill the space — that is the normal scheme.

The moment you make the container **content-sized** — remove `flex: 1` from it, or cap it with `max-height` so it can shrink for centering — those `flex: 1` children stop contributing to its natural height (basis 0 = no content height). The container collapses to just its **non-flex** children (typically a header), and everything below (body / scrollable list) is hidden by `overflow: hidden`. Symptom: "the main window is only visible to a small part."

### Solution
Change every `flex: 1` level in the chain to `flex: 1 1 auto` (or `flexGrow: 1; flexShrink: 1; flexBasis: 'auto'`). Auto basis lets each level contribute its content to the container's natural height (so it sizes correctly when content-sized and centered), while `flex-shrink: 1` + `min-height: 0` still lets the inner list shrink and scroll when the container is capped for tall content.

```js
// Container is now content-sized (NOT flex: 1) so it can be centered:
let cardStyle = css({
  display: 'flex',
  flexDirection: 'column',
  maxHeight: 'calc(100% - 6rem)', // leave free space above/below
  minHeight: 0,
  overflow: 'hidden',
})

// Every level that was `flex: 1` must become auto basis:
let cardBodyStyle = css({
  display: 'flex',
  flexDirection: 'column',
  flexGrow: 1,        // was flex: 1
  flexShrink: 1,
  flexBasis: 'auto',  // <-- the key: auto, not 0
  minHeight: 0,
})
// Repeat `flexGrow: 1; flexShrink: 1; flexBasis: 'auto'` on the list wrapper
// and the scrollable list so they keep contributing to the natural height.
```

**Center it in a bounded shell:** the content column is a flex column that fills the bounded viewport; add `justify-content: center` to it so the content-sized card is vertically centered (free space above and below) instead of pinned to the top.

```js
section: css({ display: 'flex', flexDirection: 'column', justifyContent: 'center', minHeight: 0 })
```

**Fixed-height companion (no jump):** if you also need a sidebar to keep a stable height across pages, keep it full-height instead of content-sized, add a small bottom gap with `margin-bottom`, and pin the pagination to the bottom of the panel with `margin-top: auto` so empty space never appears below the pagination.

### Relationship to the bounded-scroll-flexchain reference
That skill covers the **fill** case (`flex: 1` + `min-height: 0` so bounded scroll regions actually scroll). This one covers the **content-size** case — the collapse you hit when you stop stretching the container. Two sides of the same flex-chain problem; the auto-basis fix is what lets a panel be both content-sized and internally scrollable.

### Leaf text elements collapse too (not just panels)
The same `flex: 1` (basis 0) + `overflow: hidden` trap hits a **single text element**, not only a whole container. A label `<span>` with `flex: 1`, `display: -webkit-box`, `WebkitLineClamp: '3'`, `overflow: hidden` that is moved from a horizontal-row child (where `flex: 1` meant **width**) into a **column** flex wrapper (where `flex: 1` means **height / basis 0**) collapses to ~0px and the text disappears — the row keeps its grip/checkbox/badges, only the label text vanishes.

```js
// BAD: span in a column flex wrapper — flex:1 = flex-basis:0, + overflow:hidden → ~0px tall, text hidden
let labelStyle = css({ flex: 1, display: '-webkit-box', WebkitLineClamp: '3', WebkitBoxOrient: 'vertical', overflow: 'hidden' })

// GOOD: drop flex:1 — the span sizes to its content (clamped to 3 lines) and fills width via align-self: stretch
let labelStyle = css({ display: '-webkit-box', WebkitLineClamp: '3', WebkitBoxOrient: 'vertical', overflow: 'hidden' })
```

`WebkitLineClamp` accepts a number on the current pin (`css()` treats vendor-prefixed properties as unitless since #12121, so `WebkitLineClamp: 3` emits `-webkit-line-clamp: 3`); a string `'3'` also works. Do not add a `px` workaround.

**Detecting it:** `getBoundingClientRect().height` reads `1`, yet the element is technically *visible*, so Playwright `isVisible()` / `toHaveCount` won't catch the regression — assert the bounding-**box height** (e.g. `height > 10`) instead of visibility/count.

**Rule of thumb:** any element with `flex: 1` + `overflow: hidden` that becomes a child of a **column** flex container must use `flex: 1 1 auto` (or drop `flex: 1`), because `flex-direction: column` reinterprets `flex: 1` as height with basis 0.

## Nested Scroller Offset After Frame Navigation

**Source:** `remix3-nested-scroller-navigation-reset`  
**Extracted:** 2026-10-09  
**Context:** `/admin` data grids (chatlog, messages, lists, users, clients, webhooks, uploads) kept the previous page's scroll offset after pagination. With variable row heights the destination page height is unpredictable, so the browser clamped the stale offset — measured a 235–251px jump (`scrollTop` 253 → 14/18) and, on a shorter final page, a jump to the top.

### Problem

The app's real scroll container is `main > div` (`pageStyle`, `flex: 1; overflow-y: auto`), **not the document** (see `layout-scroll.md`). The Remix 3 frame runtime's default scroll reset is the Navigation API's `event.scroll()` (`@remix-run/component` `runtime/navigation.ts`: `if (scroll !== 'manual') event.scroll()`), which resets the **document**/top-level scrolling element only. A frame navigation that swaps `admin-content` therefore leaves the nested `pageStyle` offset untouched, and the browser clamps it when the new content is shorter.

### Solution

1. **Reset the app scroller after same-document navigations**, matching the framework's `after-transition` default. Mark the container and mount one persistent `clientEntry` in the top-level `Layout` (the document shell is not replaced by frame swaps, so it persists):

```tsx
// app/ui/layout.tsx
<div mix={pageStyle} data-page-scroller="true">…</div>
<PageScrollReset />  // clientEntry, returns null
```

```ts
// app/ui/page-scroll-reset.browser.tsx
window.navigation.addEventListener('navigate', (event) => {
  // push/replace only: traverse (Back/Forward) keeps native restoration
  // opt out when the source set data-rmx-reset-scroll="manual" ("false" alias)
})
window.navigation.addEventListener('navigatesuccess', () => {
  document
    .querySelectorAll('[data-page-scroller], [data-grid-scroll]')
    .forEach((el) => el.scrollTo({ top: 0, behavior: 'auto' }))
})
```

2. `frame.reload()` (SSE invalidation via `ConnectionIndicator`, chatlog detail) does **not** create a Navigation API navigation, so live grids are not yanked to the top.
3. A page that manages its own scroller must be excluded: the appointment create/delete panel (`CreatePanelScrollLive`) scrolls its header into view on mobile, and a generic reset would cancel it. Guard on `[data-create-panel]`, or opt the trigger out with `data-rmx-reset-scroll="manual"`.
4. Reset the bounded row region too (`data-grid-scroll` on `verwaltungGridWrap`'s host) — it has the same preserved-offset behaviour inside the bounded shell.
5. Reserve the scrollbar gutter (`scrollbarGutter: 'stable'`) on both scrollers: variable row heights toggle the scrollbar, and an unreserved gutter shifts the whole grid sideways.

### Verify by measurement

Temporary `t.serve` e2e: seed variable-content rows, `page.goto`, `page.evaluate(() => { el.scrollTop = el.scrollHeight })`, click "Weiter", then assert `[data-page-scroller].scrollTop === 0`. Before the fix the value was the clamped remainder (e.g. 18); after, 0. See `app/actions/admin/admin-grid-scroll.test.e2e.ts`.

## When to Use

- Adding a full-height page (chat, editor, dashboard) under `/admin` via `createSidebarLayout`
- A Remix 3 admin page shows a load-time vertical scrollbar because content is viewport-height inside a shorter scroll container
- "Input pinned to bottom" chat layout — also give the inner `Frame` container `flex: 1; min-height: 0` so an auto-growing input bar doesn't jump the layout
- A `/verwaltung` (or any plain-`Layout`) data grid shows a page scrollbar and you want chrome pinned while only rows scroll.
- You put `height: 100%`/`flex: 1` on a page `<section>` that shares `pageStyle` with a sibling (a tab nav) and it overflows by the sibling's height.
- A fill class is applied both inside and outside a bounded shell (full document vs frame fragment/agent panel): use `flex: 1 1 auto`, or it collapses to zero height unbounded.
- A viewport-bounded full-height Remix 3 page's inner list/sidebar won't scroll despite `overflow-y: auto`.
- A `flex: 1` child is clipped by an `overflow: hidden` wrapper that is `display: block`.
- Full-height bounding leaves a sidebar/list showing fewer items than the configured page size.
- A Remix 3 flex-column card/panel collapses to just its header after you change it from `flex: 1` to content-sized (`max-height`, centering, auto height).
- You want a vertically centered / content-sized panel inside a bounded full-height shell and the inner scroll region disappears.
- Children with `flex: 1` (basis 0) stop contributing to a container's natural height.
- A single label/text `<span>` with `display: -webkit-box; overflow: hidden` disappears from a flex-column row (text present but ~0px tall).
- A grid inside the sidebar/plain `Layout` jumps or lands mid-page when paginating, sorting, or filtering.
- The jump appears only for pages with variable row heights, because the clamp target moves.
- You expect `data-rmx-reset-scroll` to reset an inner scroll container — it will not; the runtime resets only the document.
