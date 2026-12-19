# Theme Conformance and Contrast

Consolidated from: `failure-modes.md`, `token-rules.md`, `metadata.md`, `glyph-add.md`, `cliententry-dom-styling.md`. Each section keeps the original app seams and traps; vendor API detail stays in the installed guides and package READMEs.

## Theme System and Failure Modes

**Source:** `remix3-theme-object-conformance`, `remix3-theme-css-variable-prefix`

Covers one discipline with two failure modes: styling must go through the typed theme object, and the CSS variables it resolves to use the `--rmx-` prefix. Both skills described the same underlying rule from different angles; this is the merged reference.

The app's theme system: `app/ui/theme/contract.ts` (typed token tree), `app/ui/theme/theme.ts` (the `theme` object), `app/theme.tsx` (light `Theme` + dark `DarkTheme` values). The contract maps token keys to `--rmx-*` CSS variable names.

Styling drifts out of the theme in six ways, all of which skip the contract and break dark mode:

1. **Raw `var(--rmx-...)` strings** in `css()` mixins or inline style strings. The variable name is typed as a plain string, so misspelled or removed tokens are never caught at build time.
2. **Hardcoded hex/rgba values** (e.g. `#3b82f6`, `#dc3545`) instead of theme tokens. These ignore both light and dark presets and rot when the theme changes.
3. **Bare variable names with fallbacks** — `var(--surface-lvl1, #f5f5f5)` never resolves because the theme defines `--rmx-surface-lvl1`, not `--surface-lvl1`. The light-mode fallback kicks in **in all themes**, producing invisible/low-contrast text in dark mode (`data-theme="dark"` on `<html>`).
4. **Raw variables that don't exist in the theme at all** (e.g. `var(--rmx-color-success, #28a745)`). The theme never defines `--rmx-color-success`, so the fallback hex is always used — the "theme-aware" code is actually hardcoded.
5. **A `*.background` fill token used as ink** (a text `color`, or a native control's `accent-color`). `success.background` / `warning.background` are pale tints in light mode and near-black in dark mode, so as ink they are invisible in **both** themes — an `accent-color` box filled with `success.background` vanishes into the light surface and reads as a dark blob on the dark one; `danger.background` reads acceptably as a border or icon fill but fails AA as normal-size text in dark mode (see below), so the bug is easy to inherit from danger styling. Both `tsc` and `check-theme-conformance` pass it.
6. **A token defined in the theme values but missing from the contract tree resolves to `undefined`.** `app/theme.tsx`'s `lightSurface` / `darkSurface` define `dangerBg` / `dangerText` / `dangerBorder` and the `success*` trio, while `themeVariableNames.surface` in `app/ui/theme/contract.ts` originally declared only `lvl0`–`lvl4`. `createTheme` emits only contract keys, so `--rmx-surface-danger-bg` was never written, `theme.surface.dangerText` was `undefined`, and every declaration that used it was dropped — that is why the flash banners in `app/ui/flash-banner.tsx` rendered with no background, ink, or border (`border-bottom: 1px solid undefined`) even though the layout tests passed. Fixed in the 2026-12-14 §04 re-audit by adding the six status keys to the contract tree (the values were already in `app/theme.tsx`); `app/ui/layout.test.ts` now pins the emitted variables and the rendered banner rules. Keep new keys in both the contract and the theme values.

## Theme Rules

**Source:** `remix3-theme-object-conformance`, `remix3-theme-css-variable-prefix`

- **Always** import the typed object and reference tokens by key:
  ```ts
  import { theme } from 'app/ui/theme/theme.ts'
  // theme.surface.lvl1 === 'var(--rmx-surface-lvl1)'  (the leaf is already a var(...) reference)
  // theme.colors.text.muted === 'var(--rmx-color-text-muted)'
  // theme.colors.action.primary.background === 'var(--rmx-color-action-primary-background)'
  ```
- **Never** write `var(--rmx-...)` literals or bare token names. `theme.*` leaves are typed as **`var(--rmx-...)` strings** (`createThemeContract` wraps each variable name), so interpolating `${theme.colors.border.default}` is exactly equivalent to the old literal minus any fallback.
- **Never** hardcode colors, borders, shadows, or spacing values that a token covers.
- **Fill vs. ink:** use `theme.colors.<group>.background` only as a surface fill, paired with `.foreground` text. For accent text, glyphs, a border, or a native control's `accent-color`, use `.foreground` (or an already-saturated control token such as `focus.ring`).

### `*.background` is a fill, not a text color

The `success` / `warning` / `danger` groups pair a fill with the readable on-fill color — the actual light/dark hex values live in `app/theme.tsx` (`Theme`/`DarkTheme`). The pattern to remember: `success.background` is a pale tint in light mode and near-black in dark mode, so as ink it is invisible in **both** themes; `danger.background` reads acceptably as a **border or icon fill** (≈4.6:1 light, ≈3.1:1 dark — the 3:1 non-text threshold), but as **normal-size text** it fails WCAG AA in dark mode (measured ≈3.05:1 on `#363a3e`), so it is not a safe shortcut for a danger label.

```ts
// BAD — pale fill used as ink: measured rgb(240 253 244) on rgb(247 251 255) ≈ 1.02:1
css({ color: theme.colors.success.background })

// GOOD — accent text / glyph
css({ color: theme.colors.success.foreground })
// GOOD — fill plus matching ink
css({ background: theme.colors.success.background, color: theme.colors.success.foreground })
```

`tsc` accepts any real token key and `check-theme-conformance` can only see source literals, not token roles, so role confusion passes every automated gate. After adding a status badge or accent glyph, grep for `color: theme.colors.[a-z]+.background` or measure `getComputedStyle(el).color` against its background — do not trust lint for this. The 2026-12-14 §04 re-audit fixed the remaining live `success.background` ink sites in `app/ui/agent-events-log.ts` (`kindColor`) and `app/ui/agent-chat/stream-styles.ts` (`.ae-badge-success`): success glyph ink now uses `theme.colors.success.foreground`, error glyph/text ink uses `theme.surface.dangerText`.

`accent-color` is ink too, not a fill. The browser uses it to fill a checked checkbox/radio/switch and picks the checkmark colour separately, so a pale `*.background` tint washes out against the page. `success.background` is `#f0fdf4` light / `#052e16` dark, so the control nearly disappears in light mode and reads as a dark blob in dark mode — the same ≈1.02:1 light ratio recorded above.

```ts
// BAD — pale tint: the checked control disappears into the surface
css({ accentColor: theme.colors.success.background })

// GOOD — saturated ink; a colour-carrying control token (focus.ring) also works
css({ accentColor: theme.colors.success.foreground })
```

### A cast around `theme.*` hides a wrong group

Assigning `element.style.backgroundColor = undefined` is a silent no-op — the declaration is simply absent — so a wrong token group can ship as an *unstyled* element with every gate green. Real case: an earlier `app/ui/toast.ts` and the original `FlashBanner` cast `theme.surface as Record<string, string>` and read `surface.dangerBg` / `surface.successBg` / `surface.dangerText` / `surface.dangerBorder`. `theme.surface` only had `lvl0`–`lvl4`, so every tone key was `undefined` and the toasts and flash banners rendered with no background, ink or border; the cast suppressed the `tsc` error that would have pointed at the real groups, and the conformance guard cannot see a type cast or token role. Fix: resolve the tone triple through the typed object (`tone.background`/`tone.foreground`/`tone.border`, or typed `theme.surface.*` keys that are in the contract) and never cast a theme group to `Record<string, string>`. `app/ui/toast-host.browser.tsx` and the current `app/ui/flash-banner.tsx` both use typed lookups; guard the rendered result, not the source: `app/ui/toast.test.browser.tsx` and `app/ui/layout.test.ts` assert the computed/emitted error and success fills and inks differ.

### When a token does not exist

If the required semantic color has no token, **add it to the theme** — do not hardcode a fallback:

1. Add the group/key to the contract tree in `app/ui/theme/contract.ts`.
2. Add matching values to both `Theme` and `DarkTheme` in `app/theme.tsx`.
3. Then reference `theme.colors.<group>.<key>`.

### A `var()` gradient in the `background` shorthand can disappear after hydration

**Extracted:** 2026-12-17
**Re-tested:** 2026-12-18 at pin `b6da231c` (`@remix-run/component` 1.5.0) in Chromium and Firefox — the adopted `@layer rmx` rule still drops the `background` declaration while keeping `background-clip: text` and `-webkit-text-fill-color: transparent` (`getComputedStyle(...).backgroundImage === 'none'`). The solid-colour workaround remains in place.
**Context:** A Remix 3 SSR class built with `css()` renders gradient-clipped text: `background: linear-gradient(…, var(…))`, `background-clip: text`, `-webkit-text-fill-color: transparent`.

This is not one of the six token-drift cases: the declaration is valid and the variables resolve on the element. After client style adoption at pin `9514c0df` (`remix` 3.5.0, `@remix-run/component` 1.5.0), the constructed rule for the class is missing its `background` declaration while keeping `background-clip: text`, `-webkit-text-fill-color: transparent` and any animation. The element computes `background-image: none`; the transparent fill then makes the heading/label invisible while the rest of the page renders. The gradient works when applied as an inline style, and plain single-value `background: var(…)` / `background-color` rules survive; the observed trigger was the gradient-function value containing `var()` in the shorthand.

Detect it by comparing the SSR `<style>` rule with the constructed rule in `document.adoptedStyleSheets` (one shared `@layer rmx` block; see `remix3-css-and-layout` → `references/remix3-css-and-layout/css-overrides-and-resets.md`), then reading `getComputedStyle(el).backgroundImage` (`none`) and `getPropertyValue('-webkit-text-fill-color')` (transparent). Source grep and the SSR HTML both look correct.

The verified fix is a solid colour for the text (the landing hero uses `accentText.indigo` in `app/ui/scaffold-home-page.tsx`; the `gradientShift` keyframes were removed from `app/ui/home-styles.tsx`). If a gradient must remain, re-verify after hydration; do not trust a server-only render or a screenshot of the SSR HTML. Add a browser assertion after client boot. Re-test on each Remix preview bump; if the adopted rule retains the declaration, drop this delta and the solid-colour workaround. `app/ui/lazy-frame.demo.tsx` has the same theme-gradient pattern and remains a latent instance to check if it becomes critical.

## Enforcement and Key Tokens

**Source:** `remix3-theme-object-conformance`, `remix3-theme-css-variable-prefix`

### Enforcement

`scripts/check-theme-conformance.ts` (wired into the `lint` npm script) rejects raw `var(--rmx-...)` and non-theme `var(...)` references outside `app/ui/theme/` and `app/theme.tsx`, and rejects unallowlisted raw `#hex` / `rgb()` / `rgba()` / `hsl()` / `hsla()` literals in `.ts`, `.tsx`, and `.css` files. Run `npm run lint` after styling changes.

The scanner is necessary but not sufficient: it cannot see a wrong token group, a missing contract key that resolves to `undefined`, or a fill used as ink. Those are the failure modes above; verify them by measurement (see §"Contrast Verification and `light-dark()`" below) rather than by lint.

### Extending the guard, token modules and raw-value cleanup (2026-12-18)

- **Comment stripping and false positives.** The colour-literal scanner strips `//` and `/* */` comments first: Remix issue references in comments (`#12121`, `#12557`) otherwise read as hex colours. The hex regex uses a negative lookbehind `(?<![&\w])` so HTML entities like `&#039;` are not matched.
- **Allowlist rules.** Explicit, reasoned allowlist entries cover only `app/theme.tsx`, the marketing palette (`app/ui/home-colors.ts`, `home-styles.tsx`), the `/ui` gallery CSS (`app/actions/ui/css/static-frame.css`), scroll-restoration showcase fixtures, standalone 429/500 HTML, print/PDF utilities and `*.test.*`/`*.demo.*` files. `app/ui/theme/` is scanned for colour literals now — do not hide an app-owned wrapper palette there. `app/ui/theme/menu/style-values.ts` must derive every value from `theme.*` (it previously held 55 hardcoded `light-dark()` literals that the old directory skip hid).
- **Computed media-query keys need literal types in `css()`.** Media queries cannot read CSS custom properties, so the preferred breakpoints live in `app/ui/theme/breakpoints.ts` as literal `as const` query strings (`media.lower.md`, `media.higher.md`, `media.hoverHigher.lg`, `media.hoverNoneOrLower.lg`). Use `[media.lower.md]: { ... }` in a `css()` descriptor. A helper returning plain `string`, or a `${breakpoint.md + 1}px` template, widens the descriptor to a string index signature and `css()` fails with `Argument of type ... is not assignable to parameter of type 'CSSProps'` (`'string' and 'number' index signatures are incompatible`). Keep literal `as const` strings for combined queries too.
- **Motion tokens** live in `app/ui/theme/motion.ts`: `motion.duration.fast/base/emphasis/slow` = 120/150/180/200ms and `motion.easing.standard/out/in`. Interpolate them in `css()` transitions/animations and shell template CSS; long decorative keyframes (landing float/pulse, SSE pulse, thinking dots) stay local.
- **Added type tokens:** `fontFamily.display` (Inter marketing stack), `fontSize.displaySm` / `displayMd` (36/48px), and `lineHeight.none` (1). Landing typography reads them; product UI migrated its raw declarations to tokens, while PDFKit point sizes remain the documented print exception.

### Reference: Key Tokens

Every token key and its `--rmx-*` CSS variable name is defined in `app/ui/theme/contract.ts` (the typed tree) with the light/dark values in `app/theme.tsx`. Don't memorize the table — read `theme.*` from the contract. The naming rule is mechanical: `theme.colors.<group>.<key>` → `var(--rmx-color-<group>-<key>)`, `theme.surface.<n>` → `var(--rmx-surface-<n>)`, and the space/radius/fontSize/shadow groups → `var(--rmx-space-<k>)`, `var(--rmx-radius-<k>)`, `var(--rmx-font-size-<k>)`, `var(--rmx-shadow-<k>)`.

## Remix 3 Theme: Adding a New Glyph / Icon

**Source:** `remix3-theme-glyph-add`
**Extracted:** 2026-09-06
**Context:** Extending the theme icon set (e.g. to turn a text link into an icon button) by adding a new `Glyph name="..."`.

### Problem

The theme's icon set is a closed, typed contract. There is no free-form icon until you add one; `<Glyph name="download" />` fails typecheck (`name` not assignable to `GlyphName`) and renders nothing. The set spans two files that must stay in sync:

- `app/ui/theme/glyph-contract.ts` — the `glyphNames` array (drives the `GlyphName` union and the auto-derived symbol id).
- `app/ui/theme/presets/rmx-01/glyphs.tsx` — the `glyphValues` object (the actual `<symbol>` SVG per name).

`GlyphValues = Readonly<Record<GlyphName, GlyphSymbol>>`, so every entry in `glyphNames` MUST have a matching symbol in `glyphValues`. Edit only one side and tsc fails (missing `glyphValues` key, or excess object property). Each name's id is auto-derived as `rmx-glyph-<name>` (`DEFAULT_GLYPH_ID_PREFIX = 'rmx-glyph'`); `Glyph name="x"` renders `<use xlinkHref="#rmx-glyph-x">`. `app/ui/theme/presets/rmx-01/index.ts` wires it via `createGlyphSheet(glyphValues)`, and `rmx-01` is currently the only preset.

### Solution

Add the icon to BOTH files; you must change the contract and the preset together.

`app/ui/theme/glyph-contract.ts` — add the name in alphabetical position:

```ts
export const glyphNames = [
  ...
  'copy',
  'download',
  'edit',
  ...
]
```

`app/ui/theme/presets/rmx-01/glyphs.tsx` — add a matching `symbol(...)` to `glyphValues`. Symbols use the shared `viewBox="0 0 16 16"`, `fill="none"`, `stroke="currentColor"`, `strokeWidth="1.5"`, round linecaps/joins:

```ts
download: symbol(
  createElement('path', { d: 'M8 3v6.25', fill: 'none', stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round', strokeWidth: '1.5' }),
  createElement('path', { d: 'm4.5 6.5 3.5 3.25L11.5 6.5', fill: 'none', stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round', strokeWidth: '1.5' }),
  createElement('path', { d: 'M3 11.5h10', fill: 'none', stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round', strokeWidth: '1.5' }),
),
```

Then use it: `<Glyph name="download" width={14} height={14} />`.

### Notes

- Only one preset exists today (`rmx-01`); if that changes, the new symbol must be added to every preset's `glyphValues`.
- Adding the name to the contract changes `GlyphName` globally, so the symbol must exist before typecheck passes.

## In clientEntry / Browser DOM Code

**Source:** `remix3-theme-object-conformance`, `remix3-theme-css-variable-prefix`

Stream files and other non-component DOM code build style strings by hand. Import `theme` and interpolate the token names — it is a plain frozen object of strings, safe to import client-side:

```ts
// GOOD
icon.style.color = theme.colors.action.primary.background
card.style.cssText = `border:1px solid ${theme.colors.border.default};background:${theme.surface.lvl1}`
```

This keeps type-checking (the key must exist on the contract) while still resolving per-theme.

#### Do not re-wrap the token (`var(${theme.…})`)

Because `theme.*` leaves already include `var(...)`, wrapping them again produces
`var(var(--rmx-…))`. The parser drops the **whole** declaration — assigning to
`element.style.x` rejects it outright — and the element silently falls back to
the cascade: no background, no border, inherited text colour. Two reasons it
survives review: the source contains no `var(--rmx-` literal, so
`check-theme-conformance` stays green, and the code *looks* like correct token
usage.

Recorded 2026-09-10: the uploads pending-file chips shipped like this —
`chipStyle` (`background`, `border`), `chipSizeStyle.color` and the chip remove
button's `color` in `app/actions/admin/public/admin-uploads-dropzone.tsx` were
all dead declarations, so the chips rendered as bare text with no pill chrome.
Now asserted against the resolved tokens in
`app/actions/admin/uploads/uploads-dropzone.test.e2e.ts`.

## Contrast Verification and `light-dark()`

Consolidated from: `contrast-verification.md`, `light-dark-color-scheme.md`. Each section keeps the original app seams and traps; vendor API detail stays in the installed guides and package READMEs.

### Verify Contrast by Measurement, Not by Lint

**Source:** `remix3-theme-object-conformance`, `remix3-theme-css-variable-prefix`

Both gates are blind to contrast. The app toggles dark mode by setting `data-theme="dark"` on `<html>`, so set the attribute directly to *force* a theme. Since the head bootstrap in `app/ui/theme-bootstrap.ts` also derives the attribute from `prefers-color-scheme` when no explicit choice is stored, emulating OS dark (`newContext({ colorScheme: 'dark' })`) **does** render dark on a clean profile; an explicit `localStorage.theme` / `theme` cookie wins over it. To force light on an OS-dark machine in a probe, seed `localStorage.theme = 'light'` before load; explicit light now writes `data-theme="light"` (it no longer removes the attribute). Then read computed styles:

```js
await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'))
getComputedStyle(el).color            // rendered ink
getComputedStyle(document.documentElement).getPropertyValue('--rmx-surface-danger-bg')
// '' ⇒ the variable was never emitted ⇒ theme.surface.dangerBg is undefined (failure mode 6)
// Regression guard: this variable is now emitted and asserted by app/ui/layout.test.ts.
```

A contract variable that reads back empty is the fastest confirmation of failure mode 6; a hardcoded hex shows up as the *same* `color` before and after the toggle.

#### Composite ink alpha and `opacity` before trusting the ratio

`getComputedStyle(el).color` is not the colour the user sees: it can carry alpha
(`rgba(255,255,255,0.92)`) and the element or an ancestor can set `opacity` (the
active kind-count badge uses `opacity: 0.85`). On `/admin/uploads` (2026-10-24)
comparing the raw colour to the background reported **4.76:1** for a badge whose
rendered pixels were **3.95:1** — below the 4.5:1 small-text minimum. Blend the ink
(its own alpha × every ancestor's `opacity`) over the first opaque background, then
compute the WCAG ratio from the composited colour:

```js
const parseColor = (c) => {
  let [r, g, b, a = 1] = (c.match(/[\d.]+/g) ?? []).map(Number)
  return { r, g, b, a }
}
let opacity = 1
for (let n = el; n; n = n.parentElement) opacity *= Number(getComputedStyle(n).opacity || 1)

let bgEl = el
while (bgEl && parseColor(getComputedStyle(bgEl).backgroundColor).a === 0) bgEl = bgEl.parentElement
const bg = parseColor(getComputedStyle(bgEl ?? document.body).backgroundColor)
const ink = parseColor(getComputedStyle(el).color)
ink.a *= opacity
const fg = {
  r: ink.r * ink.a + bg.r * (1 - ink.a),
  g: ink.g * ink.a + bg.g * (1 - ink.a),
  b: ink.b * ink.a + bg.b * (1 - ink.a),
}
// ratio(fg, bg) with the usual WCAG relative-luminance formula
```

Reference values from that run: inactive count badge **5.51 light / 5.76 dark**,
current page **6.73 / 4.76**, active count badge **5.40 / 3.95**. Disabled controls
(the upload button at `opacity: 0.6`) are exempt from the 4.5:1 minimum — exclude
them rather than "fixing" their ratio.

### Unstyled placeholders inherit the browser default

**Extracted:** 2026-12-18
**Context:** A custom `<input>`/`<textarea>` styled with its own `css()` descriptor
instead of `app/ui/mixins/input.ts` renders the browser's default placeholder ink.

The token contrast test and `check-theme-conformance` both pass because the problem
is a missing declaration, not a raw colour literal. In Chromium the computed
`::placeholder` colour was `rgb(117, 117, 117)` in both themes: **4.17–4.43:1** on
the light surfaces and **2.49–2.68:1** in dark, below WCAG AA for 14px placeholder
text. The shared input mixin already defines `&::placeholder`; every custom field
style must too (or compose the shared mixin):

```ts
const fieldStyle = css({
  // ...
  '&::placeholder': { color: theme.colors.text.muted },
})
```

Guard it in a browser test by defining the token on `document.documentElement`
(standalone `render()` does not install the document theme) and reading the
pseudo-element's computed colour; restore the custom property in cleanup:

```ts
let root = document.documentElement
root.style.setProperty('--rmx-color-text-muted', 'rgb(12, 34, 56)')
let result = render(<Component />)
getComputedStyle(textarea, '::placeholder').color // 'rgb(12, 34, 56)'
// afterEach: restore/remove --rmx-color-text-muted
```

App seams: `app/ui/agent-chat/shell.tsx` (`inlineTextareaStyle`,
`stackedTextareaStyle`), `app/actions/lists/public/lists-view.tsx` (new-item
textarea); tests: `app/ui/agent-chat/shell.test.browser.tsx`,
`app/actions/lists/public/lists-editor-layout.test.browser.tsx`. Any new field
style outside `app/ui/mixins/input.ts` needs its own `::placeholder` rule; verify
computed light and dark values rather than only lint.

### `light-dark()` Follows `color-scheme`, Not `data-theme`

**Source:** `remix3 § UI > Theme Tokens` — app theme toggle + vendor `light-dark()` palettes
**Extracted:** 2026-10-31
**Context:** An app sets `data-theme="dark"` / `"light"` on `<html>` for its own theme tokens, but a vendor component or copied palette uses CSS `light-dark(...)`. The app theme flips; the vendor palette does not.

#### Problem

`light-dark()` resolves from the element's **used `color-scheme`**, not from a `data-theme` attribute. Changing `data-theme` alone leaves vendor `light-dark(...)` on the OS scheme:

- OS light + app toggled dark → menus/buttons stay light on a dark page.
- OS dark + explicit light → vendor palettes stay dark.
- Menu/button palettes had this problem until the shell mapped explicit `data-theme` to `color-scheme` (`app/ui/document.tsx`). The app-owned `app/ui/breadcrumbs.tsx` uses theme tokens directly, so it never depended on `light-dark()`; the vendor component that did was deleted before 0.12.

#### Solution

Make the explicit theme drive `color-scheme` on the root, and represent explicit light as an attribute instead of removing the attribute:

```css
html[data-theme="dark"] { color-scheme: dark; }
html[data-theme="light"] { color-scheme: light; }
```

- **Server shell:** emit `data-theme="dark"|"light"` for an explicit cookie choice. No attribute means auto/OS, with `<meta name="color-scheme" content="light dark">`.
- **Inline head bootstrap:** set `data-theme` to the explicit value. In auto mode set `dark` when `prefers-color-scheme: dark`, otherwise remove the attribute so the meta follows the OS.
- **Toggle:** set `data-theme="light"` explicitly; do not call `removeAttribute` for light.
- Keep `data-rmx-preserve-attrs="data-theme"` so frame reconciliation retains the choice.

Test the exact head script, not a copy: put the script in a string module (`app/ui/theme-bootstrap.ts`) and execute it in a browser test with `new Function(themeBootstrapScript)()`. Cover explicit dark, explicit light, invalid localStorage → cookie fallback, auto-dark, and auto-light. Assert `data-theme`, not just the string's presence.

```js
// OS light, explicit dark
getComputedStyle(document.documentElement).colorScheme // 'dark'
```

## When to Use

- Task asks for an icon missing from the set (e.g. convert a text link to an icon button).
- Any `TS2339`/`TS2741`/excess-property type error on a `Glyph name=...` or `glyphValues`.
- Confirming which files define the icon set before adding one.
- A theme toggle sets `data-theme` but vendor or `light-dark()` colors stay on the OS scheme.
- Adding an explicit light theme where the old code removed the attribute, or auditing a vendor component that hardcodes `light-dark(...)`.
- A custom input/textarea (not composed from `app/ui/mixins/input.ts`) has a faint or theme-independent placeholder, especially in dark mode; verify `getComputedStyle(el, '::placeholder').color` rather than relying on token lint.
- A low-contrast/invisible label, badge, glyph, or destructive-outline button; verify by measurement with composited ink alpha and ancestor `opacity`, not by lint.
- A gradient-clipped heading or label is visible in server HTML but disappears after hydration; computed `background-image` is `none` while the text fill is transparent.
- Writing a browser test for inline head-script theme selection.
