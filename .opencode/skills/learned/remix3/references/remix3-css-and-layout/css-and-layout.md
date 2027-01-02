# CSS and Layout: Overrides, Resets, Layout, Scroll Chains, and Responsive Patterns

**Consolidated:** 2027-01-02 namespace digest from `css-overrides-and-resets.md`, `layout-and-responsive.md`. Each former file is preserved as an H2 section below; its own provenance lines stay at the top of that section.

**Sections:** CSS Overrides, Cascade Layers, and Element Resets · Layout, Scroll Chains, and Responsive Patterns.

---
## CSS Overrides, Cascade Layers, and Element Resets

**Consolidated:** 2026-12-17 from `cascade-layer-overrides.md`, `element-resets.md`.

**Source:** `remix3-css-override-cascade-layer`

**Extracted:** 2026-09-10
**Revalidated:** 2026-12-21 against source `de73497a` (`@remix-run/component` 1.5.0). Every `css()` class shares **one** `@layer rmx` block: client `src/style/stylesheet.ts:37` defines `REMIX_UI_STYLE_LAYER = 'rmx'`, `:143-151` inserts a single `@layer rmx {}` grouping rule into the adopted sheet (`insertRule` at `:149`), `:164-199` inserts each class's rules inside it, and SSR `src/server/stream.ts:2072-2090` wraps each collected rule in `@layer rmx { … }`. **Guide 04 matches this mechanism at source `de73497a` (#12535, hover comment refreshed by #12598; `node_modules/remix/guides/04-rendering-ui.md:409-641` and `:642-678`): §"Styling with css and dynamic style values" and §"Cascade layers and app-owned design tokens" describe one shared `rmx` layer, normal specificity/source-order resolution for nested selectors, and the layered-`!important` reversal.** The 2026-12-14 §04 re-audit corrected two stale app comments that still described sibling sub-layers (`app/ui/layout/nav-actions-styles.ts`, `app/ui/mixins/admin-table.ts`); no runtime rules changed.
**Context:** Joined segmented button groups (period/status switchers on `/verwaltung/appointments`, `/verwaltung/offerings`, `/appointments/new`) rendered with a doubled divider and the vendor button's border colour instead of the theme token. Every segment was wrapped in `css({ '& button': { borderRight: … } })`; the radii and padding from that same block applied, the `border-*` declarations did not.

### Mechanism

`remix/component` puts **every** `css(...)` rule into a single cascade layer, `rmx`:

```css
@layer rmx {
  .rmxc-13464qnk3l09y { … }
  .rmxc-13464qnk3l09y button { border-right: 1px solid var(--rmx-color-border-default); }
}
```

The vendor README documents the top-level contract (`node_modules/remix/src/component/README.md`, "Cascade Layers": *"Remix UI emits generated css(...) rules under the rmx cascade layer. Unlayered CSS outranks layered CSS, so use explicit layer order when mixing Remix UI with global styles."*) and this app pins the order in `app/ui/theme/runtime.ts` + `app/ui/theme/layers.ts`:

```css
@layer rmx-reset, rmx;
```

Inside that one layer the normal CSS cascade applies: **important declarations beat normal ones; among declarations of the same importance, specificity decides, then source order.** A later-registered class wins ties (its rules are appended to the shared block) but never beats a more specific earlier rule. Consequences:

- A rule nested under a wrapper (`& button`, `& > *`, `& tbody td`) is an ordinary `rmx` rule now. It can win on specificity (`.wrapper button` is 0,1,1 against one class at 0,1,0), and loses only to a more specific or later equal-specificity declaration.
- Properties the competing mixin never sets apply normally either way.
- Unlayered **normal** stylesheet rules beat every `rmx` rule; the reverse holds for **important** declarations (unlayered behaves as the last layer, so `rmx` important beats unlayered important). A later app layer (`@layer rmx-reset, rmx, app`) wins normal declarations but loses important ones to `rmx`. Keep that asymmetry in mind before moving a fix into a global layer.

#### Parent → child rules

A nested selector in a parent's style (`&:hover .title`, `& tbody td`, `& > button`) is compiled into the parent's class rule inside the shared `rmx` layer. Whether it beats the child's own class depends on the usual cascade — specificity first, then insertion order — and a parent's more specific nested rule can win contested properties. The shared stacked-card layouts (`app/ui/mixins/admin-table.ts` `mobileCards`, copied as `listsCardsStyle` in `app/ui/admin-lists-page.tsx`) restyle `& tbody td` over `table.td`; they keep `!important` only where it is still load-bearing (row background vs `table.row`'s `&:nth-child(even)`, `min-width: 0` vs the page floors). The cell padding/border/ellipsis and row-reveal boosts were retired once the nested selectors out-specified the single-class mixins (`app/ui/css-layer-shape.test.browser.tsx` pins that shape).

Two follow-on details:

- `!important` is still the deterministic escape and still wins over the competing normal declarations. The app keeps boosts only where they remain load-bearing (segmented borders, card row background vs the `:nth-child(even)` zebra, `min-width` vs page floors) and relies on nested-selector specificity where it already wins (card cell declarations, row reveals). Removing a remaining boost is optional cleanup with no runtime win; keep the layout guards (`test/responsive.ts` `assertMobileCards()`, the `/admin/lists` phone e2e) green either way.
- Removing the cell's `overflow: hidden` changes its automatic minimum size: the grid item now contributes its min-content width, so one long unbreakable value widened the card track past the viewport (38px overflow at 390px). Add `min-width: 0` to the cell rule when the card layout switches it to `overflow: visible`.

### Fix patterns

1. **Override on the target element, after the mixin, with `!important` for contested properties** (used for the segmented groups — `app/ui/mixins/segmented.ts`):

```tsx
<button mix={[button({ tone }), segmentedButton({ isFirst, isLast })]}>
```
```ts
// segmented.ts — the class is on the button, after the mixin, and the
// declarations the mixin also sets carry !important.
borderLeft: isFirst ? undefined : '0 !important',
borderRight: isLast ? undefined : `1px solid ${theme.colors.border.default} !important`,
```
`!important` beats the mixin's non-important `border` shorthand deterministically, whatever the selector specificity or insertion order. The same escape hatch is still appropriate for contested properties in a **parent's** nested rule (`app/ui/mixins/admin-table.ts` `mobileCards`, `app/ui/admin-lists-page.tsx` `listsCardsStyle`, `app/ui/mixins/verwaltung-grid.ts` `verwaltungGridDensity`) and for same-specificity base overrides (`app/ui/mixins/segmented.ts`, `actionSegLabeled`, the floating-action column/header/cell widths). `floatingRowReveal` and the `/lists` row reveals (`app/actions/lists/public/lists-view.tsx`) rely on the nested selector's specificity without a boost. Do not use `!important` for properties the child leaves unset — it is noise and hides which rule is load-bearing.

2. **Re-render the markup with app classes** instead of restyling the vendor component — the pattern the app chose for breadcrumbs (`app/ui/breadcrumbs.tsx` explains why: the vendor component hardcodes `light-dark(...)` values that ignore `data-theme`, and its layers make overrides unreliable).

3. **Use a later/global layer** only for genuinely global needs: declare a layer after `rmx` (e.g. `@layer rmx-reset, rmx, app;`) and put raw CSS there. Remember the important-declaration reversal above. Keep `var(--rmx-…)` out of source (theme-conformance lint) — interpolate `theme.*` tokens instead.

### Verifying (styles are not in `document.styleSheets`)

The generated rules live in an adopted stylesheet plus a sheet whose `cssRules` access throws, so `document.styleSheets` iteration shows nothing and is misleading (see `remix3-css-and-layout` → `references/remix3-css-and-layout/css-and-layout.md`). The adopted sheet now has one `@layer rmx { … }` block whose child rules are the class rules in registration order:

```js
// page.evaluate()
let block = document.adoptedStyleSheets
  .flatMap((sheet) => [...sheet.cssRules])
  .find((rule) => rule instanceof CSSLayerBlockRule && rule.name === 'rmx')
let classRules = block ? [...block.cssRules] : []
```

Use CDP for matched styles:

```js
const cdp = await context.newCDPSession(page)
await cdp.send('DOM.enable'); await cdp.send('CSS.enable')
const { root } = await cdp.send('DOM.getDocument', { depth: -1 })
const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '.wrapper button' })
const matched = await cdp.send('CSS.getMatchedStylesForNode', { nodeId })
// rule.selectorList.text is the *nested* text ('& button')
```

Then confirm with `getComputedStyle` — a declaration that lost the cascade contest is simply absent from the computed value, and longhands expanded from a `var()` shorthand report `<empty>` in `cssProperties` even when the declaration is valid. Check the contested properties individually: a rule whose uncontested properties all apply can still be losing the ones that matter.

**Guard:** do not reintroduce per-class sublayer index probes or old sublayer assumptions; the shared `rmx` layer uses normal specificity/source order.

### Related

- `remix3-css-and-layout` → `references/remix3-css-and-layout/css-and-layout.md` — shared `rmx` cascade, parent→child rules, and remaining `!important` escapes.
- `remix3-theme-conformance` — token usage rules that apply to whichever fix you pick.

---

### Post-hydration style adoption guard (#12598)

**Guard:** `css()` style adoption preserves `var()`-valued shorthands and their untouched longhand sides since #12598 (`0b14d054` / `1e4551f6`). Do not reintroduce explicit physical-longhand workarounds; keep the post-hydration computed-style guards in `app/actions/lists/lists-compact-layout.test.e2e.ts` and `app/ui/app-footer.test.e2e.ts` as regression coverage for future bumps.

Detect a regression by comparing the SSR `<style>` rule with the constructed rule in `document.adoptedStyleSheets` and reading `getComputedStyle()` after client boot; `document.styleSheets` does not show the generated rules (see § Verifying).

---

### Dynamic `css()` class deduplication can lose to a later static class

**Extracted:** 2026-12-20
**Re-tested:** 2026-12-20 at source `b6da231c` (still active on `9ab112e2`).
**Context:** `/appointment` week grid. The header and body each composed a static
base style plus the same dynamic `css({ gridTemplateColumns })` mix. With four
visible days the header computed `44px repeat(4, 1fr)`, while the body kept
`44px repeat(7, 1fr)`, so day columns did not align under their headers.

#### Problem

The style runtime de-duplicates identical `css()` declarations and inserts each
class rule once, in first-registration order. When two elements compose the same
dynamic class but different static classes that set the same property, the shared
dynamic rule can be inserted after the first static rule and before the second:

```ts
const headerRowStyle = css({
  display: 'grid',
  gridTemplateColumns: `${LABEL_WIDTH}px repeat(7, 1fr)`,
})
const gridBodyStyle = css({
  display: 'grid',
  gridTemplateColumns: `${LABEL_WIDTH}px repeat(7, 1fr)`,
})

// One class, shared by both elements.
let columns = css({ gridTemplateColumns: `${LABEL_WIDTH}px repeat(${visibleDays}, 1fr)` })

<div mix={[headerRowStyle, columns]} />
<div mix={[gridBodyStyle, columns]} />
```

Observed order inside the adopted `@layer rmx` block (all selectors 0,1,0):

1. `.headerRowStyle`
2. `.dynamicColumns` — emitted once
3. `.gridBodyStyle`

The dynamic class wins for the header but loses to the later body base rule.
SSR HTML and `getComputedStyle(header)` alone look correct; only comparing both
elements after client boot exposes the mismatch.

#### Solution

Do not declare a static default for a property that is always supplied by a
shared dynamic `css()` mixin. Give the dynamic declaration sole ownership:

```ts
const headerRowStyle = css({ display: 'grid' }) // no gridTemplateColumns
const gridBodyStyle = css({ display: 'grid' }) // no gridTemplateColumns

let columns = `${LABEL_WIDTH}px repeat(${visibleDays}, 1fr)`
<div mix={[headerRowStyle, css({ gridTemplateColumns: columns })]} />
<div mix={[gridBodyStyle, css({ gridTemplateColumns: columns })]} />
```

If a static fallback must remain, do not rely on insertion order. Use a single
deterministic declaration path (for example a parent-scoped custom property
consumed by one rule) or the documented contested-property `!important` escape.

#### When to Use

- Two or more elements compose the same dynamic `css({...})` mix plus different
  static base styles that also set the dynamic property.
- One element reflects the dynamic value after hydration while a sibling using
  the same value keeps its default (mismatched grid tracks, spacing, colours, or
  borders).
- A sibling `getComputedStyle()` comparison disagrees even though the dynamic
  value appears in the SSR stylesheet.

Guard with a computed-style assertion after client boot, not an SSR substring
check:

```ts
assert.equal(
  getComputedStyle(body).gridTemplateColumns,
  getComputedStyle(header).gridTemplateColumns,
)
```

---

### Element Resets (`hidden`, SVG, native select)

Consolidated from: `hidden-attribute-display-override.md`, `svg-reset-inline-wrap.md`, `native-select-flex-contain.md`. Each section keeps the original app seams and traps; vendor API detail stays in the installed guides and package READMEs.

#### Author `display` in `css()` Beats `[hidden]`

**Source:** `remix3-hidden-attribute-display-override`
**Extracted:** 2026-09-15
**Context:** Remix 3 (`remix/component` `css()` mixins) components that show/hide an element by toggling the native `hidden` attribute from a `clientEntry` or an event handler.

##### Problem

The native `hidden` attribute is hidden only by the **user-agent** stylesheet rule `[hidden] { display: none }`.
An author rule that sets `display` (`inline-flex`, `flex`, `block`, …) wins the origin cascade, so the UA rule
never applies and the element stays visible.

`remix/component`'s `css()` emits an author class rule, so any host whose descriptor sets `display` becomes immune
to `hidden`:

```ts
export const clearSelectionBtnCss = css({
  display: 'inline-flex', // author rule — beats the UA [hidden] rule
  // ...
})
```

```ts
clearBtn.hidden = n === 0 // no visual effect — the button stays visible
clearBtn.toggleAttribute('hidden', n === 0) // same
```

Symptom: a control shows when it should be hidden — a "clear selection" button visible with nothing
selected, an empty pending/validation banner reserving a flex line, a helper box that never collapses. It is
tempting to "fix" it by setting `style.display = 'none'` in JS, which then drifts from the attribute contract.

##### Solution

Add a nested `[hidden]` guard to the same `css()` descriptor. It compiles to `.class[hidden]`, which
out-specifies the bare `.class` rule (same cascade layer):

```ts
export const clearSelectionBtnCss = css({
  display: 'inline-flex',
  // ...
  '&[hidden]': { display: 'none' },
})
```

The repo applies this guard to every element it toggles via `hidden` in
`app/actions/admin/uploads/uploads-grid-css.ts` (`pendingListCss`, `validationErrorCss`,
`clearSelectionBtnCss`).

Consistent alternatives:
- Toggle a `data-*` attribute and style `&[data-x='true'] { display: none }`.
- Conditionally render the element server-side instead of toggling `hidden`.
- If a `clientEntry` must hide it, keep toggling the attribute and the CSS guard — not `style.display`.

If the `display` comes from a *different* composed mixin/layer rather than this descriptor, also read
`remix3-css-and-layout` → `references/remix3-css-and-layout/css-and-layout.md` before choosing `!important`.

#### Remix 3: inline SVG wraps because of the `rmx-reset` display rule

**Source:** `remix3-svg-reset-inline-wrap`
**Extracted:** 2026-09-15
**Context:** A Remix 3 (`remix/component`) page renders an icon/glyph next to text (pagination "Weiter ›", a chip, a plain text link with a chevron). The icon appears on the line above the label instead of beside it.

##### Problem

The app injects a global reset into the `rmx-reset` cascade layer (`app/ui/theme/runtime.ts` + `app/ui/theme/layers.ts`):

```css
:where(img, svg) { display: block; }
```

An `<svg>` is therefore **block-level by default**. In any host that is not a flex/grid container — a plain inline `<a>`, `<span>`, or inline `<div>` — the SVG takes its own line and pushes the text below it. The markup is correct; only the computed layout is wrong, so `tsc`, render tests, and HTML assertions all pass.

Symptom: the chevron renders above "Zurück" instead of `‹ Zurück`.

##### Solution

Make the **host** a flex container so the SVG becomes a flex item and sits inline:

```ts
const pageLink = css({
  display: 'inline-flex',
  alignItems: 'center',
  gap: '4px',
  // ...
})
```

Fix the shared control, not each call site. In this repo the pagination links are centralized in `app/ui/mixins/admin-table.ts` (`table.pageLink` / `table.pageLinkDisabled`), so one change fixed every admin grid.

Notes:

- If the host is already a flex item (e.g. inside a `display: flex` toolbar), the computed `display` is blockified from `inline-flex` to `flex` — still correct.
- `remix/component` mixins that already declare `display: inline-flex` (`button()`, `table.searchBtn`, `table.sortLink`, `table.filterTab`) do **not** hit this. The bug appears in hand-rolled links/spans that only set padding/background.
- Prefer `gap` on the host over margins on the glyph.

##### How to find the rule

The reset lives inside an `@layer`, so scanning only top-level `document.styleSheets[*].cssRules` for a selector containing `svg` finds nothing. Walk the rules recursively and match the element:

```ts
const hits = await page.evaluate(() => {
  const svg = document.querySelector('a svg')!
  const out: { layer: string; sel: string; style: string }[] = []
  function walk(rules: CSSRuleList, layer: string) {
    for (const rule of Array.from(rules)) {
      const grouping = rule as CSSGroupingRule
      const style = rule as CSSStyleRule
      if (grouping.cssRules && !style.selectorText) {
        walk(grouping.cssRules, layer + ' > ' + ((rule as { name?: string }).name ?? rule.constructor.name))
        continue
      }
      const sel = style.selectorText
      if (sel && svg.matches(sel) && /display/.test(style.style?.cssText ?? '')) {
        out.push({ layer, sel, style: style.style.cssText })
      }
    }
  }
  for (const sheet of Array.from(document.styleSheets)) {
    try { walk(sheet.cssRules, '') } catch {}
  }
  return out
})
// → [{ layer: 'rmx-reset', sel: ':where(img, svg)', style: 'display: block;' }]
```

The fast tell: `getComputedStyle(svg).display === 'block'` on an SVG you wrote inline.

#### Containing Native `<select>` in Flex Layouts

**Source:** `native-select-flex-contain`
**Extracted:** 2026-06-07
**Context:** A sidebar with `<select>` elements for resource, year, and week selection where long option text caused the select to overflow its parent container.

##### Problem

Native HTML `<select>` elements have an intrinsic minimum width determined by their longest `<option>` text. In flex layouts, this intrinsic width prevents the select from shrinking below the option text width, even with `flex: 1`. This causes:

- `<select>` overflowing its flex parent
- Sibling elements getting pushed or squeezed
- Layout breaking when dynamic data contains long option labels

```css
/* ❌ This alone won't contain a select with long options */
.container {
  display: flex;
}
.select {
  flex: 1;
}
```

##### Solution

The `<select>` element needs **four** properties working together to override its intrinsic sizing in a flex container:

```css
.select {
  flex: 1; /* allow growing, but also allow shrinking */
  min-width: 0; /* override flex item auto min-size (key fix) */
  width: 100%; /* set explicit width for the browser to respect */
  overflow: hidden; /* clip any content that still overflows */
}
```

Without `min-width: 0`, the flex item's minimum size defaults to `auto`, which means it won't shrink below its content's minimum intrinsic width — i.e., the longest option text. Setting `min-width: 0` overrides this and allows the select to shrink below its content width.

Without `width: 100%`, some browsers still use the intrinsic width for layout calculations.

###### Full Example

```typescript
// Plain CSS
select {
  flex: 1;
  min-width: 0;
  width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
}

// CSS-in-JS (Remix/Rails/etc.)
const selectStyle = css({
  flex: 1,
  minWidth: 0,
  overflow: 'hidden',
  width: '100%',
})
```

```tsx
<select>
  <option>Short</option>
  <option>Very long resource description that would overflow</option>
</select>
```

###### How It Looks in a Flex Row

```css
.row {
  display: flex;
  gap: 8px;
}

/* Each select stays within its column */
.column-select {
  flex: 1;
  min-width: 0;
  width: 100%;
  overflow: hidden;
}
```

The dropdown popup (the native browser overlay showing all options) will still display at full width — that's expected and can't be controlled via CSS. This fix only constrains the visible `<select>` widget itself.

#### When to Use

- A `hidden` / `toggleAttribute('hidden', …)` toggle has no visible effect.
- The element's `css()` descriptor (or an upstream mixin it composes) sets `display`.
- A previously working `hidden`-based show/hide "stops working" after `display` is added to the style.
- Reviewing a `css()` descriptor that sets `display` on an element the JS toggles with `hidden`.
- An icon/glyph and its label render on separate lines in a `remix/component` page (pagination, toolbars, chips, text links).
- `getComputedStyle(svg).display === 'block'` on an inline SVG.
- Adding a new hand-rolled link/span with an icon — give the host `display: inline-flex; align-items: center; gap`.
- When a `<select>` inside a flex container overflows or pushes siblings
- When option text is loaded from dynamic data (user-generated content, API responses, seeded test data)
- In sidebars, navigation panels, or any fixed-width container with `<select>` elements
- Works for both regular CSS and CSS-in-JS (styled-components, Emotion, Remix `css()` helper)
- Does NOT apply to custom select components (those use non-native rendering and aren't affected)

---

## Layout, Scroll Chains, and Responsive Patterns

**Consolidated:** 2026-12-17 from `layout-scroll.md`, `responsive-layout.md`.

Consolidated from: `full-height-sidebar-shell.md`, `plain-layout-bounded-grid.md`, `layout-and-responsive.md`, `content-sized-flex-panel.md`, `nested-scroller-navigation-reset.md`. Each section keeps the original app seams and traps; vendor API detail stays in the installed guides and package READMEs.

### Full-Height Pages Inside the Remix 3 Sidebar Shell

**Source:** `remix3-full-height-page-in-sidebar-shell`  
**Extracted:** 2026-08-01  
**Context:** Chat/agent pages rendered via `createSidebarLayout` (e.g. `/admin/workflowagent2`) showed a permanent ~10% vertical scrollbar at load and the input bar sat below the fold.

#### Problem

A page inside the admin sidebar shell (via `renderAdminPage` / `createSidebarLayout`) that sets `height: 100vh` overflows its container. `100vh` is the *viewport* height, but the visible box is `viewport − MainNav − footer − breadcrumbs − shell padding`. The chat page is exactly as tall as the stacked chrome, so the shared `pageStyle` scroll container (`app/ui/layout.tsx`) always shows a scrollbar.

It cannot be fixed by changing only the page. Remix 3 `Frame` splices content inline with **no wrapper element**, so the page is a direct child of the shared `pageStyle` scroll container. Without height-constraining the shell itself, `flex: 1; min-height: 0` on the page has nothing definite to fill — an earlier fix attempt that only changed the page never worked.

#### Solution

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

### Bounding a Plain-Layout Data Grid (no page scrollbar)

**Source:** `remix3-plain-layout-bounded-grid`  
**Extracted:** 2026-10-09  
**Context:** `/verwaltung` appointments/offerings/resources/offering-configs grids render in the top-level `Layout` (NOT `createSidebarLayout`). A default 15-row page overflowed the shared `pageStyle` scroll container by ~150px at a 900px viewport, so the page always showed a scrollbar and the title/filters/table header scrolled away with the rows.

#### Problem

The top-level `Layout` (`app/ui/layout.tsx`) already ships a bounded chain: `main { flex: 1; overflow: hidden }` → `pageStyle { flex: 1; overflow-y: auto }`. `body` is `min-height: 100vh` and `<html>` sets `overflow-y: scroll`, but the **document does not scroll** — `pageStyle` (`main > div`) is the scroll container (`documentElement.scrollHeight === clientHeight`; `pageStyle.scrollHeight` is the one that overflows).

A page cannot fix this by putting `height: 100%` or `flex: 1` on its own `<section>`: `pageStyle` also holds a **sibling above the section** — the Verwaltung tab nav (`app/ui/verwaltung-nav.tsx`) — so `height: 100%` on the section overflows by exactly the nav's height. The existing sidebar-shell `fullHeightTargets` mode does not apply (this is the plain `Layout`, which also renders frame fragments for agent panels).

#### Solution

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

`1 1 auto` is the safety property: the same classes are also applied when there is **no** bounded shell (a frame fragment loaded into an agent panel), where a content-sized ancestor + `flex-basis: 0` + `min-height: 0` collapses the grid to zero height (see the Layout, Scroll Chains, and Responsive Patterns section below). Auto basis keeps it content-sized there and filling only when bounded.

Density goes on the table wrapper, desktop-scoped, with `!important` because it competes with the shared cell mixins' own class rules inside the `rmx` layer; the nested `& thead th`/`& tbody td` selectors are more specific than a single class, but `!important` keeps the density override deterministic across vendor rule changes (see the CSS Overrides, Cascade Layers, and Element Resets section above):

```ts
export const verwaltungGridDensity = css({
  '@media (min-width: 769px)': {
    '& thead th': { position: 'sticky', top: 0, zIndex: 1, padding: `${theme.space.xs} ${theme.space.md} !important` },
    '& tbody td': { padding: `${theme.space.xs} ${theme.space.md} !important` },
  },
})
```

Measured at 1280×900 with 15 rows: row height 47→39px, header 35→27px, `pageStyle.scrollHeight === clientHeight`, and the table wrapper `scrollHeight === clientHeight` (no scrollbar anywhere). The page never scrolls at any height; below ~865px viewport only the row region scrolls while chrome stays pinned.

#### Verify by measurement

Temporarily boot the real grid in an e2e (`t.serve(await createTestServer((r) => router.fetch(r)))`, seed 15 rows, admin cookie), `page.setViewportSize`, then `page.evaluate` the boxes:

```js
let pageEl = document.querySelector('main > div')
return { pageScroll: pageEl.scrollHeight, pageClient: pageEl.clientHeight,
         wrapScroll: wrap.scrollHeight, wrapClient: wrap.clientHeight,
         rowHeight: row.getBoundingClientRect().height }
```

`pageScroll === pageClient` is the "page never scrolls" assertion. Delete the harness afterwards.

#### Sidebar-shell variant (admin grids)

`createSidebarLayout` also accepts a **per-render** `fullHeight` override — `renderAdminPage(render, activeItem, content, { fullHeight })` — which wins over the path-based `fullHeightTargets`. The `/admin` grids use it to bound themselves only in list view (`fullHeight: !(editRow || creating)`), so the two-column edit/create panel keeps normal document scrolling. The fill chain is the same `dataGridFill`/`dataGridWrap` pair (`app/ui/mixins/data-grid.ts`, re-exported as the `verwaltungGrid*` aliases) and the row region is marked `data-grid-scroll` for the navigation reset (see the Layout, Scroll Chains, and Responsive Patterns section below). Intermediate wrappers (e.g. the clients `#client-grid-section` → `#client-grid-content`) each need the fill class, or the row region never gets a definite height.

### Viewport-Bounded Scroll Regions: flex chain & the block-clip gotcha

**Source:** `remix3-bounded-scroll-flexchain`  
**Extracted:** 2026-09-02  
**Context:** Remix 3 `/lists` editor — a custom layout (not the sidebar-shell factory) rendered inside the top-level `Layout`. After bounding the shell to the viewport, a 25-item element list stopped scrolling, a 5-item list pushed rows below the fold, and the sidebar clipped its list.

#### Problem
Once a Remix 3 page's shell is bounded to the available height (`height: 100%` on the page grid + `grid-template-rows: minmax(0, 1fr)`), nested flex containers need `min-height: 0` so children can shrink below their content. The silent failure: a **`display: block` wrapper with `overflow: hidden` clips a `flex: 1` child instead of letting it scroll**. The child keeps its content height and the block wrapper clips it at the wrapper's height (forced by the bounded parent), so later rows are unreachable even though `overflow-y: auto` is set on the child. Symptoms: "a 25-item list stopped scrolling", "I can only see 4/23 elements", "the sidebar page size looks too small".

#### Solution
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

#### Scrollbar styling
Use standard properties — `scrollbarWidth: 'thin'`, `scrollbarColor: '<thumb> <track>'` (with theme tokens) — because the remix-ui `css()` runtime emits nested `&::-webkit-scrollbar` rules that **Firefox ignores**, leaving the list without a scrollbar. Note: scoping with `@supports not selector(::-webkit-scrollbar)` does **not** work, since Firefox reports `CSS.supports('selector(::-webkit-scrollbar)')` as `true`.

#### `flex: 1` is basis `0%` since remix #12121

`css({ flex: 1 })` emits the real `flex: 1 1 0%` shorthand (`flexGrow: 1; flexShrink: 1; flexBasis: 0%`); before #12121 it emitted `flex: 1px` (basis `1px`), which masked the collapse. In an ancestor whose height is auto (`min-height: 100vh`, not `height`), a percentage basis resolves to **content**, so a `shell > main > page` fill chain grows with its content instead of staying viewport-bounded — the page scroller reports `scrollHeight - clientHeight === 0`, inner grids stop scrolling, and mobile "the page should scroll" e2e guards fail.

Use a **definite** zero basis for viewport-fill chains:

```ts
flex: '1 1 0' // basis 0 (length), not flex: 1 (basis 0%)
```

Keep `flex: '1 1 auto'` for content-sized columns (`dataGridFill`, content-sized panels) where the basis must follow content. The admin shell (`app/ui/layout.tsx` `shellCss`/`mainStyle`/`pageStyle`) uses `1 1 0` for this reason; see the Layout, Scroll Chains, and Responsive Patterns section below.

The same basis-0 reading collapses a leaf text `<span>` when it moves from a row child (where `flex: 1` means width) into a column wrapper (where it means height): drop `flex: 1` or use `flex: '1 1 auto'`. Detect it by asserting `getBoundingClientRect().height > 10`, not Playwright `isVisible()` / count.

Vendor `css()` numeric conventions are documented in `node_modules/remix/src/component/README.md` ("Styling"): numbers become `px` except for zero, unitless properties, and custom properties; vendor-prefixed and shorthand properties follow their grammar (so `WebkitLineClamp: 3` and `animation: 2` are unitless). Use strings for times/angles (`'200ms'`, `'45deg'`).

### Content-Sized Flex Panel Collapse (flex-basis: 0 children)

**Source:** `remix3-content-sized-flex-panel`  
**Extracted:** 2026-09-03  
**Context:** Remix 3 `/lists` editor (custom layout rendered in the top-level `Layout`). Converting a full-height editor card into a content-sized, vertically centered one made the card collapse to just its header — the body and element list vanished and the page looked "destroyed" (the card rendered ~40px tall).

#### Problem
A flex-column container whose children use `flex: 1` (= `flex: 1 1 0%`, i.e. **flex-basis: 0%**) only has height because something stretches it. When the container itself is `flex: 1` against a bounded parent, `flex-grow` stretches it and the `flex: 1` children fill the space — that is the normal scheme.

The moment you make the container **content-sized** — remove `flex: 1` from it, or cap it with `max-height` so it can shrink for centering — those `flex: 1` children stop contributing to its natural height (basis 0 = no content height). The container collapses to just its **non-flex** children (typically a header), and everything below (body / scrollable list) is hidden by `overflow: hidden`. Symptom: "the main window is only visible to a small part."

#### Solution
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

#### Relationship to the bounded-scroll-flexchain reference
That skill covers the **fill** case (`flex: 1` + `min-height: 0` so bounded scroll regions actually scroll). This one covers the **content-size** case — the collapse you hit when you stop stretching the container. Two sides of the same flex-chain problem; the auto-basis fix is what lets a panel be both content-sized and internally scrollable.

#### Leaf text elements collapse too (not just panels)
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

### Nested Scroller Offset After Frame Navigation

**Source:** `remix3-nested-scroller-navigation-reset`  
**Extracted:** 2026-10-09  
**Context:** `/admin` data grids (chatlog, messages, lists, users, clients, webhooks, uploads) kept the previous page's scroll offset after pagination. With variable row heights the destination page height is unpredictable, so the browser clamped the stale offset — measured a 235–251px jump (`scrollTop` 253 → 14/18) and, on a shorter final page, a jump to the top.

#### Problem

The app's real scroll container is `main > div` (`pageStyle`, `flex: 1; overflow-y: auto`), **not the document** (see the Layout, Scroll Chains, and Responsive Patterns section below). The Remix 3 frame runtime's default scroll reset is the Navigation API's `event.scroll()` (`@remix-run/component` `runtime/navigation.ts`: `if (scroll !== 'manual') event.scroll()`), which resets the **document**/top-level scrolling element only. A frame navigation that swaps `admin-content` therefore leaves the nested `pageStyle` offset untouched, and the browser clamps it when the new content is shorter.

#### Solution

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
  // opt out when the source set data-rmx-reset-scroll="manual"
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

#### Verify by measurement

Temporary `t.serve` e2e: seed variable-content rows, `page.goto`, `page.evaluate(() => { el.scrollTop = el.scrollHeight })`, click "Weiter", then assert `[data-page-scroller].scrollTop === 0`. Before the fix the value was the clamped remainder (e.g. 18); after, 0. See `app/actions/admin/admin-grid-scroll.test.e2e.ts`.

### Shared Full-Document Footer and Single-Viewport Landing

**Extracted:** 2026-12-19
**Context:** `HomePage`, `Layout`, and the legal pages each owned separate footer
markup. The home footer was ~72px tall while `Layout`'s was ~21px, product pages
had no Impressum/Datenschutz links, and the landing page overflowed a 1440×900
viewport.

#### Solution

1. **One shared footer across every full-document shell.** Use
   `AppFooter` (`app/ui/app-footer.tsx` + `app/ui/footer-styles.ts`) in
   `HomePage`, `Layout`, and `LegalShell`. Public surfaces use the default
   `surface="public"`; `Layout` passes `surface="app"` to add “Nach oben”.
   Never add a bespoke footer back to a page shell.
2. **Keep server-only footer triggers server-rendered.** The footer’s “Suche”
   button carries `data-command-palette-open`; `CommandPaletteHost`
   (`app/ui/command-palette.browser.tsx`) delegates document clicks for that
   selector and passes the clicked element as the fallback return-focus target.
   This avoids mounting a second client entry solely to open the palette:

   ```ts
   document.addEventListener('click', (event) => {
     let target = event.target
     if (!(target instanceof Element)) return
     let trigger = target.closest<HTMLElement>('[data-command-palette-open]')
     if (!trigger) return
     event.preventDefault()
     requestOpen(trigger)
   }, { signal })
   ```

3. **“Nach oben” must target the real app scroller.** Product pages scroll inside
   `[data-page-scroller]`, not the document. `FooterBackToTop`
   (`app/ui/footer-back-to-top.browser.tsx`) calls
   `scroller.scrollTo({ top: 0, behavior })`, falls back to `window` for
   document-flow shells, honours `prefersReducedMotion()`, and focuses the first
   `h1` with `preventScroll` so keyboard users land at the content start.
4. **Keep the desktop row compact without losing target size.** Use a
   `1fr auto 1fr` grid (copyright / legal links / utilities), `lineHeight.none`
   and an absolute `::before` for the 24px hit area. Anchor the pseudo-element
   upward inside the footer: an `inset` that extends below a bottom-of-page
   footer raises `documentElement.scrollHeight` by a few pixels and breaks the
   no-scroll assertion.
5. **Buttons need a real 24px box on mobile.** `assertMobilePage`
   (`test/responsive.ts`) measures `button.getBoundingClientRect()`, which does
   not include `::before`. Give footer `<button>`s `minHeight: '1.5rem'` at
   `media.lower.md` (and disable the pseudo extension); anchors can keep the
   pseudo-only target.
6. **Landing budget is a regression contract.** The home page is document-flow,
   not a bounded `Layout` scroller. It must satisfy
   `documentElement.scrollHeight <= clientHeight + 1` at 1440×900. The current
   fit depends on the one-line desktop hero (`1.75fr/1fr` grid, `displaySm` at
   `<=xl`), horizontal icon/copy AI cards, no repeated AI CTA, compact
   `space-evenly` main layout, and the ~21px footer. Adding content or footer
   height requires re-running `app/actions/home/home-layout.test.e2e.ts`.

#### Verification

- `app/actions/home/home-layout.test.e2e.ts` — all header/main sections and
  footer fit 1440×900, no document overflow, home footer height matches `Layout`
  footer within 1px.
- `app/ui/app-footer.test.e2e.ts` — legal/contact links on public, legal, and app
  surfaces; footer command-palette open + focus restore; back-to-top scroll and
  `h1` focus.
- `app/actions/mobile-route-matrix.test.e2e.ts` — catches missing real button
  target size and mobile wrapping regressions.

### When to Use

- Adding a full-height page (chat, editor, dashboard) under `/admin` via `createSidebarLayout`
- Adding or changing a full-document footer, or wiring a footer utility such as
  the command-palette trigger or “Nach oben”
- The landing page no longer fits a 1440×900 viewport after content/footer changes
- A mobile target-size assertion fails because only a `::before` expanded a
  `<button>`’s hit area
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

---

### Responsive Layout, Hover Reveal, and Row Actions

Consolidated from: `admin-grid-responsive-panels.md`, `floating-row-actions.md`, `layout-and-responsive.md`, `responsive-show-hide.md`. Each section keeps the original app seams and traps; vendor API detail stays in the installed guides and package READMEs.

#### Responsive admin grids and the two-column edit panel

**Extracted:** 2026-10-08  
**Context:** The `/verwaltung` appointments, resources and offering-configs grids.

Three of five grids had no mobile layout (dates and row actions scrolled off the
right edge), and opening the inline edit/create panel clipped the grid columns even
on a 1440px desktop because the fixed table `min-width` exceeded the space left by
the panel.

##### 1. Every app grid needs `mobileCards` plus `data-label`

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

##### 2. Two-column edit panels clip the grid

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
  (see `references/remix3-css-and-layout/css-and-layout.md`).
- Without `@media (min-width: 1101px)` it fights `mobileCards`, which sets
  `min-width: 0 !important` below 768px; two `!important` declarations then resolve by
  specificity, then source order, and the mobile card layout can lose.

Apply the class to the grid section only when a panel shares the row:
`mix={[table.minWidth0, hasFormPanel ? table.twoColumnGrid : undefined]}`.

##### 3. Sidebar-shell grids: the 640px floor still clips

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

##### 4. Short result sets: don't grow the row region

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

##### 5. Stacked layout: put the opened panel first

Below 1100px the panel stacks under the grid. `PageScrollReset` returns the
page scroller to the top after a frame navigation, so opening `?editing=<id>`
from a row leaves the editor off-screen. Add `order: -1` at
`@media (max-width: 1100px)` on the panel wrapper (or on its grid item) so the
panel the user just opened is the first thing in view. This trades strict
DOM/visual order on phones for a visible editor; the grid stays reachable
below.

##### 6. Nested cell content inside `mobileCards`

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
  the CSS Overrides, Cascade Layers, and Element Resets section above), so
  `white-space: normal` / `overflow: visible` /
  `text-overflow: clip` now apply. The two-line stack still needs its own
  `min-width: 0` + per-line `max-width: 100%`: each line is `nowrap`, so as a
  flex item it sizes to max-content and would overflow the cell that no longer
  clips.
- When the second line is optional (a nullable `capabilities` text), render an
  empty span with `min-height: 1.2em` instead of omitting it; otherwise row
  heights alternate between one and two lines.

Verify with `wrap.scrollWidth === wrap.clientWidth` at 390px, then run
`PLAYWRIGHT_MOBILE=1 … app/actions/mobile-route-matrix.test.e2e.ts`.

##### Verification

Measure, do not eyeball: at ~1440px with the panel open,
`wrap.scrollWidth === wrap.clientWidth` (no horizontal overflow) and the `Aktionen`
header is visible. At 390px, `getComputedStyle(thead).display === "none"` and every
`td[data-label]` is present.

For the sidebar-shell variant, also measure the focused table at 1440px
(`/admin/users?editing=2`): wrapper ~548px, table ~536px, no horizontal
overflow. In list view with a short page, assert the wrap height matches the
table height instead of the 918px page scroller.

##### Related

- `references/remix3-css-and-layout/css-and-layout.md` — why the card/`min-width` overrides need
  `!important`, and the shared `rmx` parent→child cascade
- `references/remix3-css-and-layout/css-and-layout.md` — the `dataGrid*` fill chain and
  `flex: 1 1 auto`
- `remix3 § Data > Data-Table Grids & Writes` — the data layer behind these grids

#### Floating row actions for wide admin grids

**Extracted:** 2026-10-28  
**Context:** Admin and Verwaltung data grids in this app (`/admin/lists`, `/admin/users`, `/admin/chatlog`, `/admin/clients`, `/verwaltung/appointments`, `/verwaltung/offerings`, `/verwaltung/resources`, `/verwaltung/offering-configs`). Shared implementation: `app/ui/mixins/admin-table.ts` (`floatingActions*`, `floatingRowReveal`, `floatingTrailingFade`) plus `app/ui/admin-row-actions-overlay.browser.tsx`. Reveal mechanics: the Layout, Scroll Chains, and Responsive Patterns section above; list-sidebar variant: `app/ui/lists-layout.tsx`.

**Updated:** 2026-11-23

##### Problem

A 6–7 column admin grid inside the ~896px content column pushes the Aktionen column behind a horizontal scrollbar, or wastes 80–120px on it. The current treatment reserves a narrow kebab gutter and reveals the joined `table.actionGroup` to its left when the kebab or overlay is hovered, or when keyboard focus enters the row. The kebab stays visible, pins the overlay open on click, and moves focus into the actions.

Do **not** collapse the kebab gutter to zero width. A zero-width action column makes the persistent trigger float directly over the trailing date/count cell — visibly detached and overlapping data in `/admin/lists` and `/admin/clients`. Reserve 44px for the kebab; the action overlay still reclaims the rest of the old action column by covering the previous cell.

Copying that to every grid is wrong:

- the action buttons are still one hover/click away — a persistent kebab helps discovery but does not make every action immediately visible,
- it covers the last data cell, which must then be redundant (a timestamp, or something the edit panel repeats),
- grids with one action (messages), bulk selection (uploads), or blocked self-actions (users) carry their own affordance and may not overflow.

Adopt per grid when the table has width pressure or the product wants one consistent row-action interaction, and the covered cell is disposable; keep the visible group (`table.actionGroup` / `actionSeg`) everywhere else.

##### Contract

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
- Blocked actions stay focusable via the vendor behavior mixin: `buttonBehavior({ disabled: blocked, focusableWhenDisabled: true })` plus `type={blocked ? 'button' : 'submit'}`, never native `disabled`. The mixin emits `aria-disabled="true"` + `data-disabled`, and its capture-phase guards keep the blocked button from submitting. The hover-hidden cluster is only revealed by `:has(:focus-visible)`; native `disabled` drops the control from the tab order, so its reason becomes unreachable. Seam and test recipe: `remix3-rendering-ui/rendering-ui.md` §"Focusable-disabled buttons and button-like rows".
- Below the breakpoint hide the kebab (`display: none`) and let the normal action column render in flow. Do not keep the trigger visible beside the already-visible action group.

##### Pitfalls (observed 2026-10-28; extended 2026-11-23)

1. **A breakpoint constant used as a `css()` key must include `@media `.** With `const m = '(min-width: 1200px) and (hover: hover)'` and `css({ [m]: { … } })` the rules silently do nothing — the cluster stayed visible at 1440px and every e2e opacity assertion failed. Store the full query (`'@media (min-width: 1200px) and (hover: hover)'`) or write the key inline.
2. **`innerText` reflects `text-transform: uppercase`.** Admin `table.th` uppercases labels, so `header.innerText.includes('Aktionen')` is false even when the label is visible. Compare case-insensitively; `textContent` sees hidden labels too, so it cannot prove visibility.
3. **`CSS.escape` is browser-only.** A Playwright test that builds `[data-row-id="…"]` in Node cannot call it; escape `"` and `\` with a small helper.
4. `:focus-within` pins the cluster open after a pointer click; gate on `:has(:focus-visible)` (see the Layout, Scroll Chains, and Responsive Patterns section below).
5. **Playwright cannot click the hidden cluster on its own.** Hover the kebab first; hovering only the row must leave the cluster at `opacity: 0; pointer-events: none`. The pre-click hit test is documented in `remix3 § Tooling > Testing`→ `references/remix3-testing/testing.md`.
6. **Zero-width action columns break the persistent-trigger variant.** The kebab is absolutely positioned inside the action cell; with a zero-width cell it lands over the last data column instead of in its own gutter. Keep the 44px column and assert its width, not `≤1px`.
7. **Hydration-gap clicks are silent no-ops.** The trigger is server-rendered but its delegated controller attaches after hydration. Expose a `data-admin-row-actions-ready` marker and wait for it in E2E before clicking the kebab.

##### Measured fit (2026-11-21)

The persistent-kebab variant is active on `/admin/lists`, `/admin/users`, `/admin/chatlog`, `/admin/clients`, `/verwaltung/appointments`, `/verwaltung/offerings`, `/verwaltung/resources`, and `/verwaltung/offering-configs`. The clients grid was migrated from a 120px visible action column to the 44px kebab gutter; its date column no longer runs under the trigger. Clients already fit at 1440px, so this migration was for interaction consistency rather than overflow. The Verwaltung grids adopted the same interaction for consistency; offerings keeps configuration/edit/delete in the overlay cluster while its right-click menu remains available.

##### How to verify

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

#### remix3 CSS: hover reveal of child/nested elements

**Source:** `remix3-css-hover-reveal`  
**Extracted:** 2026-08-24  
**Revalidated:** 2026-11-19 against source `9e4da4d3` (`@remix-run/component` 1.3.0).

**Revised:** 2026-11-23 — row action overlays are trigger-gated on the kebab across all admin/Verwaltung grids and `/lists` item rows. Guide 04 §"Styling with css and dynamic style values" gained the per-style `@layer rmx.*` paragraph at #12352; the reveal mechanics below are unchanged, and the app's hover reveals are exercised by `app/actions/admin/admin-grid-floating-actions.test.e2e.ts` and `app/actions/lists/lists-row-toolbar.test.e2e.ts` on the current pin.

##### Current behavior

`css()` emits nested parent→child rules verbatim and the browser applies them inside the adopted `@layer rmx` stylesheet, where the nested selector competes on specificity and insertion order. `&:hover > *`, `&:hover > [data-row-action]`, and `&:hover [data-row-action]` all match (verified in Chromium + Firefox); complex child selectors (`& > form > button`, `& > a`) also work, so per-button group styling can live on the container.

The pre-fix fallback — a `clientEntry` toggling inline `style.opacity` because these selectors emitted nothing — is gone. Do not reintroduce it on current builds.

##### Preferred solution: trigger-gated reveal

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
- **Cascade caveat (`d0a8767a`):** the cluster's own style sets `opacity`/`pointer-events`. All `css()` classes share one `@layer rmx` block, so the parent's nested reveal rule out-specifies the cluster's single-class rule; the app therefore dropped the `!important` boosts from its reveals (keep the nested selector, not a boost) — see the CSS Overrides, Cascade Layers, and Element Resets section above.
- **`:focus-visible` ≠ `:focus-within` for pointer interactions.** A mouse click focuses the button but does **not** match `:focus-visible`. `:focus-within` therefore pins the cluster open for as long as that button keeps focus.
- **Reorder trap (observed on /lists):** keyed sibling reorders do not always move the clicked row's DOM node. Moving a row *down* leaves the clicked row's node in place (the following row is `insertBefore`-moved), so the clicked ↑/↓ button keeps focus while the row that slid under the stationary cursor used to reveal its own cluster via row `:hover` — two toolbars visible at once. With trigger-gated reveal, the row under the pointer stays passive; keep `:focus-visible` gating so only a keyboard-triggered cluster opens.
- **Remove the opacity transition on the cluster.** When a reorder swaps hover between adjacent rows, a symmetric fade leaves both clusters partially visible for ~120 ms (a "duplicated" toolbar). An instant swap shows exactly one.
- **Restore focus explicitly after a reorder.** Re-inserting the focused row detaches it and blurs the button (focus falls to `<body>`), so re-focus the same ↑/↓ button by item id after the update (`handle.queueTask`); when the move reaches a boundary that button is disabled, fall back to focusing the row. Pointer-restored focus is not `:focus-visible`, so it does not re-open the cluster.
- **Dual-mode menus need one state and one visible surface.** Render the inline touch menu and floating desktop cluster from the same open state. On desktop, hide the inline menu with CSS and reveal the floating cluster through `[data-*-actions-open]`; focus the first floating action. On touch/narrow, focus the first inline menu button. Outside-pointer dismissal must exempt both the menu and the floating cluster.
- No frame-reload re-init is needed — the CSS class survives DOM replacement.
- Keep `pointer-events: none` at rest so clicks reach the row; reveal sets it back to `auto`.
- **Gate destructive actions separately** (e.g. the `data-confirm` prompt the row actions already carry), never by trapping clicks on the cluster with `pointer-events`: the reveal already uses `pointer-events` for hit-testing, so overloading it breaks the reveal and leaves the destructive action without its confirmation gate.

##### Why trigger-gated: pointer interception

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

##### App state (2026-11-23)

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

##### Touch and dense rows

- Hover is unreachable on touch. Keep the kebab visible and let it open an
  inline menu; on desktop the same kebab reveals/pins the floating cluster. See
  `remix3 § UI > Client Entries`→ `references/remix3-client-entries/client-entries.md`.
- Do not add a separate always-visible touch cluster when the kebab is already
  the interaction contract; one state and one visible surface is easier to
  verify and avoids duplicate menus.
- Force-reveal an actively-editing row with a conditional style/class (`opacity: 1; pointerEvents: auto`).

##### How to verify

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

#### Responsive show/hide: one descriptor, width+pointer media, and the 800×400 browser suite

**Extracted:** 2026-11-04  
**Context:** `/lists` compact-layout work (row action cluster/kebab, editor header, global header drawer) found three unrelated-looking hides failing for three different reasons. Code: `app/actions/lists/public/lists-styles.ts`, `app/actions/lists/public/lists-view.tsx`, `app/actions/lists/public/lists-client.tsx`, `app/ui/main-nav.tsx`.

##### Problem

- A shared desktop-only `display: none` mixed into a control's base style does nothing, while the same mixin works on the parent.
- A touch-only treatment keyed on `(hover: none)` does not apply in a narrow mouse window.
- A browser component test flips because it runs at 800×400 and its JS fallback keys on rendered geometry instead of input capability.

##### 1. Own the base display and the hide in one class

`css()` emits every class into one shared `@layer rmx` block; inside it specificity decides first and insertion order only breaks ties (mechanism: the CSS Overrides, Cascade Layers, and Element Resets section above). Two single-class `display` rules are still order-sensitive, so a shared hide composes unpredictably with a base style that sets `display`:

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

##### 2. `(hover: none)` is input capability, not viewport width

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

##### 3. Component browser tests run at 800×400

In this repo, `*.test.browser.tsx` runs in an 800×400 viewport even though `playwright.config.ts` sets none, so a new `max-width: 900px` rule applies in the browser suite. The `/lists` kebab became rendered at 800, the `offsetParent !== null` focus heuristic focused it, and the row-focus assertions failed. Branch on pointer capability:

```ts
let touchPointer = window.matchMedia('(hover: none)').matches
if (touchPointer && trigger && trigger.offsetParent !== null) { trigger.focus(); return }
row.focus()
```

After a breakpoint change, run the affected browser suite in addition to the e2e geometry test; use `page.setViewportSize` at 390/820/1440 for real-layout assertions.

##### Verification

- Geometry e2e: `app/actions/lists/lists-compact-layout.test.e2e.ts` asserts label/composer/status-strip/header width, cluster-vs-kebab visibility, `documentElement.scrollWidth <= innerWidth`, and the notification bell at 390/820/1440.
- Measure with a real server: `getBoundingClientRect()` and `getComputedStyle()`; `renderToString` has no layout.
- Verify layer contests with CDP, not `document.styleSheets` (see the CSS Overrides, Cascade Layers, and Element Resets section above).

##### Related

- `references/remix3-css-and-layout/css-and-layout.md` — shared `@layer rmx` mechanism and the `!important`/specificity escapes.
- `references/remix3-css-and-layout/css-and-layout.md` — hover/focus reveal selectors.
- `references/remix3-client-entries/client-entries.md` — `/lists` row/menu/focus specifics updated by this delta.
- `remix3 § Tooling > Testing`→ `references/remix3-testing/testing.md` — media branches depend on the Playwright viewport.

#### When to Use

- A wide admin table's actions column overflows or costs too much width.
- You are adopting `table.floatingActions*` in a new grid.
- You want a discoverable persistent kebab without giving up the hover-revealed action group.
- A `css()` media override in this app silently does nothing (check the key prefix first).
