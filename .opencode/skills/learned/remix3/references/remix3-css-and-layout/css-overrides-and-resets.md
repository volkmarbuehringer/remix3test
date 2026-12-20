# CSS Overrides, Cascade Layers, and Element Resets

**Consolidated:** 2026-12-17 from `cascade-layer-overrides.md`, `element-resets.md`.

**Source:** `remix3-css-override-cascade-layer`

**Extracted:** 2026-09-10
**Revalidated:** 2026-12-14 against source `8493fd30` (`@remix-run/component` 1.4.0). Every `css()` class shares **one** `@layer rmx` block: client `src/style/stylesheet.ts:35` defines `REMIX_UI_STYLE_LAYER = 'rmx'`, `:75-85` inserts a single `@layer rmx {}` grouping rule into the adopted sheet (`insertRule` at `:81`), `:172-181` inserts each class's rules inside it, and SSR `src/server/stream.ts:2072-2090` wraps each collected rule in `@layer rmx { … }`. Pins up to `f2e79b36` instead emitted one `@layer rmx.<class>` sublayer per style; that sublayer contest is why the app carries `!important` boosts, and the boosts remain valid under the shared layer. **Guide 04 now matches this mechanism at source `8493fd30` (#12535; `node_modules/remix/guides/04-rendering-ui.md:467-476,651-681`): §"Styling with css and dynamic style values" and §"Cascade layers and app-owned design tokens" describe one shared `rmx` layer, normal specificity/source-order resolution for nested selectors, and the layered-`!important` reversal. The previous pin `7b157437` still carried the stale per-style sublayer text.** The 2026-12-14 §04 re-audit also corrected two stale app comments that still described sibling sub-layers (`app/ui/layout/nav-actions-styles.ts`, `app/ui/mixins/admin-table.ts`); no runtime rules changed.
**Context:** Joined segmented button groups (period/status switchers on `/verwaltung/appointments`, `/verwaltung/offerings`, `/appointments/new`) rendered with a doubled divider and the vendor button's border colour instead of the theme token. Every segment was wrapped in `css({ '& button': { borderRight: … } })`; the radii and padding from that same block applied, the `border-*` declarations did not (on the old sublayer pin).

## Mechanism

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

Inside that one layer the normal CSS cascade applies: **important declarations beat normal ones; among declarations of the same importance, specificity decides, then source order.** A later-registered class still wins ties (its rules are appended to the shared block), but it no longer beats a *more specific* earlier rule the way a later sublayer did on pins ≤ `f2e79b36`. Consequences:

- A rule nested under a wrapper (`& button`, `& > *`, `& tbody td`) is an ordinary `rmx` rule now. It can win on specificity (`.wrapper button` is 0,1,1 against one class at 0,1,0), and loses only to a more specific or later equal-specificity declaration.
- Properties the competing mixin never sets apply normally either way.
- Unlayered **normal** stylesheet rules beat every `rmx` rule; the reverse holds for **important** declarations (unlayered behaves as the last layer, so `rmx` important beats unlayered important). A later app layer (`@layer rmx-reset, rmx, app`) wins normal declarations but loses important ones to `rmx`. Keep that asymmetry in mind before moving a fix into a global layer.

### Parent → child rules

A nested selector in a parent's style (`&:hover .title`, `& tbody td`, `& > button`) is compiled into the parent's class rule inside the shared `rmx` layer. Whether it beats the child's own class now depends on the usual cascade — specificity first, then insertion order — not on which sublayer was registered first. The old guarantee ("a parent can only style properties the child's own style leaves unset") is gone: a parent's more specific nested rule can now win contested properties.

Concrete case found in the 2026-11-19 §04 re-audit (on the old sublayer pin): the shared stacked-card layouts (`app/ui/mixins/admin-table.ts` `mobileCards`, copied as `listsCardsStyle` in `app/ui/admin-lists-page.tsx`) are applied to the wrapper and restyle `& tbody td`. Every cell also composes `table.td`, whose later sublayer kept `padding: 8px 12px`, `border-bottom: 1px solid`, `overflow: hidden`, `text-overflow: ellipsis`, and `white-space: nowrap`; the card layout's `4px 0` padding / no divider / wrapping never applied. `table.row`'s zebra background likewise beat the card background on even rows. The 2026-11-19 §04 re-audit found the old sublayer model had silently dropped the card declarations; `mobileCards`/`listsCardsStyle` now keep `!important` only where it is still load-bearing (row background vs `table.row`'s `&:nth-child(even)`, `min-width: 0` vs the page floors). The cell padding/border/ellipsis boosts and the reveal `opacity`/`pointer-events` boosts were retired after the 2026-12-09 `d0a8767a` bump showed the nested selectors out-specify the single-class mixins in the shared `rmx` layer (`app/ui/css-layer-shape.test.browser.tsx` pins that shape).

Two follow-on details:

- `!important` is still the deterministic escape and still wins over the competing normal declarations. The app has since retired the boosts where specificity alone wins (card cell declarations, row reveals) and kept them where they remain load-bearing (segmented borders, card row background vs the `:nth-child(even)` zebra, `min-width` vs page floors). Removing a remaining boost is optional cleanup with no runtime win; keep the layout guards (`test/responsive.ts` `assertMobileCards()`, the `/admin/lists` phone e2e) green either way.
- Removing the cell's `overflow: hidden` changes its automatic minimum size: the grid item now contributes its min-content width, so one long unbreakable value widened the card track past the viewport (38px overflow at 390px). Add `min-width: 0` to the cell rule when the card layout switches it to `overflow: visible`.

## Fix patterns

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

## Verifying (styles are not in `document.styleSheets`)

The generated rules live in an adopted stylesheet plus a sheet whose `cssRules` access throws, so `document.styleSheets` iteration shows nothing and is misleading (see `remix3-css-and-layout` → `references/remix3-css-and-layout/layout-and-responsive.md`). The adopted sheet now has one `@layer rmx { … }` block whose child rules are the class rules in registration order:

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

> Historical: on pins ≤ `f2e79b36` each class was its own `rmx.<class>` sublayer, so the sublayer's first-seen index (render order) alone predicted the winner and a later sublayer beat any specificity. Those index probes are obsolete; do not carry them into new tests.

## Related

- `remix3-css-and-layout` → `references/remix3-css-and-layout/layout-and-responsive.md` — shared `rmx` cascade, parent→child rules, and remaining `!important` escapes.
- `remix3-theme-conformance` — token usage rules that apply to whichever fix you pick.

---

## CSS Serialization Gotcha: var()-valued shorthand + longhand in one `css()` descriptor

**Extracted:** 2026-12-18
**Re-tested:** 2026-12-19 at pin `b6da231c` in Chromium — the accepted trigger is a `var()`-valued shorthand followed by an overlapping longhand.
**Context:** `/lists` item rows in `app/actions/lists/public/lists-view.tsx` combined `padding` with `paddingRight` in one `css()` descriptor. The adopted rule kept only `padding-right`; top/bottom/left computed `0`, rows collapsed to 29px, and the 36px row-menu box overlapped the rows above and below. The 2026-12-19 visual audit confirmed the same loss in the shared page scroller gutters, lists card-body padding, joined icon-button borders, the settings danger-zone border, the agent-events confirmation gate, and customer chat bubble radii.

### Problem

When one `css()` descriptor sets a `var()`-valued shorthand and a later overlapping longhand, SSR emits a valid rule but Chromium's CSSOM serializer drops the shorthand's untouched sides while the client style manager adopts `style[data-rmx-style]` into `document.adoptedStyleSheets`. Observed:

```ts
css({
  padding: '0 var(--rmx-space-lg)',
  paddingTop: 'var(--rmx-space-lg)',
  paddingBottom: 0,
})
```

The adopted class rule retains only `padding-top` and `padding-bottom`; `padding-left`/`padding-right` compute `0`. The same loss was confirmed for `border` + `borderLeft`/`borderRight` and `borderRadius` + corner longhands.

```ts
css({
  padding: `${theme.space.sm} ${theme.space.md}`,
  paddingRight: '12.5rem',
})
```

produced only `padding-right: 12.5rem` in the adopted `@layer rmx` class rule; `getComputedStyle(row).padding` was `0px 200px 0px 0px`. TypeScript and `css()` accept the descriptor, and the SSR HTML is correct — only the adopted stylesheet and computed style reveal the loss. Literal shorthands such as `border: 0`, `margin: 0`, and `font: inherit` expand safely; the Chromium bug requires a `var()` (or equivalent unresolved custom-property function) in the shorthand.

### Solution

Write each side as an explicit longhand in the descriptor:

```ts
css({
  paddingTop: theme.space.sm,
  paddingBottom: theme.space.sm,
  paddingLeft: theme.space.md,
  paddingRight: '12.5rem',
})
```

Add a geometry regression assertion (for `/lists`, `app/actions/lists/lists-compact-layout.test.e2e.ts` checks the kebab rect stays inside its row at 390 / 820 / 1440px). Verify the adopted class rule in `document.adoptedStyleSheets` and the computed value with `getComputedStyle()` after client boot; `document.styleSheets` does not show the generated rules (see § Verifying). Existing post-hydration guards live in `app/ui/app-footer.test.e2e.ts` (page gutters/grid alignment) and `app/actions/lists/lists-compact-layout.test.e2e.ts` (card padding and joined action borders).

### When to Use

- A `css()` descriptor mixes a `var()`-valued shorthand and a later overlapping longhand (observed with `padding`, `border`, and `borderRadius`; treat `margin` + `marginTop`, `background` + `backgroundColor`, `gap` + `rowGap`, and similar pairs as suspect and verify the adopted rule).
- A computed side is unexpectedly `0`/missing after hydration even though the source sets the shorthand, or the shorthand side of a rule renders as if unpadded.
- A row/control box is taller than its row and overlaps adjacent rows, or spacing/borders apply only on the longhand side.

---

## Dynamic `css()` class deduplication can lose to a later static class

**Extracted:** 2026-12-20
**Re-tested:** pin `b6da231c` (`@remix-run/component` 1.5.0), Chromium.
**Context:** `/appointment` week grid. The header and body each composed a static
base style plus the same dynamic `css({ gridTemplateColumns })` mix. With four
visible days the header computed `44px repeat(4, 1fr)`, while the body kept
`44px repeat(7, 1fr)`, so day columns did not align under their headers.

### Problem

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

### Solution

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

### When to Use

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

## Element Resets (`hidden`, SVG, native select)

Consolidated from: `hidden-attribute-display-override.md`, `svg-reset-inline-wrap.md`, `native-select-flex-contain.md`. Each section keeps the original app seams and traps; vendor API detail stays in the installed guides and package READMEs.

### Author `display` in `css()` Beats `[hidden]`

**Source:** `remix3-hidden-attribute-display-override`  
**Extracted:** 2026-09-15  
**Context:** Remix 3 (`remix/component` `css()` mixins) components that show/hide an element by toggling the native `hidden` attribute from a `clientEntry` or an event handler.

#### Problem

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

#### Solution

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
`remix3-css-and-layout` → `references/remix3-css-and-layout/css-overrides-and-resets.md` before choosing `!important`.

### Remix 3: inline SVG wraps because of the `rmx-reset` display rule

**Source:** `remix3-svg-reset-inline-wrap`  
**Extracted:** 2026-09-15  
**Context:** A Remix 3 (`remix/component`) page renders an icon/glyph next to text (pagination "Weiter ›", a chip, a plain text link with a chevron). The icon appears on the line above the label instead of beside it.

#### Problem

The app injects a global reset into the `rmx-reset` cascade layer (`app/ui/theme/runtime.ts` + `app/ui/theme/layers.ts`):

```css
:where(img, svg) { display: block; }
```

An `<svg>` is therefore **block-level by default**. In any host that is not a flex/grid container — a plain inline `<a>`, `<span>`, or inline `<div>` — the SVG takes its own line and pushes the text below it. The markup is correct; only the computed layout is wrong, so `tsc`, render tests, and HTML assertions all pass.

Symptom: the chevron renders above "Zurück" instead of `‹ Zurück`.

#### Solution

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

#### How to find the rule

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

### Containing Native `<select>` in Flex Layouts

**Source:** `native-select-flex-contain`  
**Extracted:** 2026-06-07  
**Context:** A sidebar with `<select>` elements for resource, year, and week selection where long option text caused the select to overflow its parent container.

#### Problem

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

#### Solution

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

##### Full Example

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

##### How It Looks in a Flex Row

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

### When to Use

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
