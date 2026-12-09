# Element Resets (`hidden`, SVG, native select)

Consolidated from: `hidden-attribute-display-override.md`, `svg-reset-inline-wrap.md`, `native-select-flex-contain.md`. Each section keeps the original app seams and traps; vendor API detail stays in the installed guides and package READMEs.

## Author `display` in `css()` Beats `[hidden]`

**Source:** `remix3-hidden-attribute-display-override`  
**Extracted:** 2026-09-15  
**Context:** Remix 3 (`remix/component` `css()` mixins) components that show/hide an element by toggling the native `hidden` attribute from a `clientEntry` or an event handler.

### Problem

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

### Solution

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
`remix3-css-and-layout` → `references/remix3-css-and-layout/cascade-layer-overrides.md` before choosing `!important`.

## Remix 3: inline SVG wraps because of the `rmx-reset` display rule

**Source:** `remix3-svg-reset-inline-wrap`  
**Extracted:** 2026-09-15  
**Context:** A Remix 3 (`remix/component`) page renders an icon/glyph next to text (pagination "Weiter ›", a chip, a plain text link with a chevron). The icon appears on the line above the label instead of beside it.

### Problem

The app injects a global reset into the `rmx-reset` cascade layer (`app/ui/theme/runtime.ts` + `app/ui/theme/layers.ts`):

```css
:where(img, svg) { display: block; }
```

An `<svg>` is therefore **block-level by default**. In any host that is not a flex/grid container — a plain inline `<a>`, `<span>`, or inline `<div>` — the SVG takes its own line and pushes the text below it. The markup is correct; only the computed layout is wrong, so `tsc`, render tests, and HTML assertions all pass.

Symptom: the chevron renders above "Zurück" instead of `‹ Zurück`.

### Solution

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

### How to find the rule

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

## Containing Native `<select>` in Flex Layouts

**Source:** `native-select-flex-contain`  
**Extracted:** 2026-06-07  
**Context:** A sidebar with `<select>` elements for resource, year, and week selection where long option text caused the select to overflow its parent container.

### Problem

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

### Solution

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

#### Full Example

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

#### How It Looks in a Flex Row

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

## When to Use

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
