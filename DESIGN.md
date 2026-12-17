# newapp design system

Status: **active (2026-12-17)**. This is the contributor guide for visual and
interaction decisions. The audit that motivated the latest pass, including its
full measurements and remaining decisions, is
[docs/design-system-audit-2026-12-17.md](docs/design-system-audit-2026-12-17.md).

## Visual direction

- **Product:** a compact, technical operations UI. JetBrains Mono is used for
  the whole product, including labels and notices. Neutral slate surfaces,
  restrained radii, small type and dense tables are deliberate. Status colour
  is reserved for state, not decoration.
- **Marketing:** the public landing page uses Inter and the shared indigo brand
  with amber/emerald marketing accents. It is intentionally more open and
  expressive than the product interior. Its decorative accent constants and
  text-safe variables live in [app/ui/home-colors.ts](app/ui/home-colors.ts)
  and [app/ui/home-styles.tsx](app/ui/home-styles.tsx); brand indigo comes from
  the theme, not a local palette.
- **Two surfaces, one brand:** indigo is the single brand accent (`colors.brand`)
  and the solid primary-action role (`colors.action.primary` mirrors it). The
  logo, landing and global CTAs read those tokens, and product primary actions
  use the same indigo instead of separate slate/black/indigo primaries.
  Secondary actions stay neutral and red is reserved for danger/error
  semantics — never as a brand accent.

## Theme implementation

The token contract is split into four files:

| File                                                 | Responsibility                                                                         |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------- |
| [app/ui/theme/contract.ts](app/ui/theme/contract.ts) | Token names, types, the `theme` object of `var(--rmx-*)` references, and `ThemeValues` |
| [app/theme.tsx](app/theme.tsx)                       | Light and dark values; exports `Theme` and `DarkTheme`                                 |
| [app/ui/theme/runtime.ts](app/ui/theme/runtime.ts)   | Serialises values to `--rmx-*` custom properties, emits the reset, supports selectors  |
| [app/ui/document.tsx](app/ui/document.tsx)           | Renders `Theme` and `DarkTheme.Style`, the bootstrap script and the CSP nonce          |

Custom properties are emitted for light (`:root`) and dark
(`[data-theme="dark"]`). The document carries `data-theme` only when the user
has an explicit choice; otherwise the bootstrap follows the OS preference.
The choice is stored in `localStorage` and a `theme` cookie so the first paint
is correct. `html[data-theme]` also sets `color-scheme`, which is required for
vendor `light-dark()` styles and the standalone error pages.

Use the typed `theme` object in `css()` and component code. Do not write
`var(--rmx-*)` or invent new non-theme custom properties outside
`app/ui/theme/`; `scripts/check-theme-conformance.ts` (run by `npm run lint`)
rejects both. **It does not yet reject raw hex/rgb literals** — see the open
decisions.

## Colour

### Neutral surfaces and text

| Role                  | Token                   | Light     | Dark      |
| --------------------- | ----------------------- | --------- | --------- |
| Page / lowest surface | `surface.lvl0`          | `#f7fbff` | `#363a3e` |
| Raised surface        | `surface.lvl1`          | `#f0f4f7` | `#313539` |
| Recessed surface      | `surface.lvl2`          | `#eef2f6` | `#2d3135` |
| Deeper surface        | `surface.lvl3`          | `#e8ecf0` | `#262a2e` |
| Strongest surface     | `surface.lvl4`          | `#dee2e6` | `#1e2226` |
| Primary text          | `colors.text.primary`   | `#313539` | `#dee2e6` |
| Secondary text        | `colors.text.secondary` | `#4b5054` | `#b8bcc0` |
| Muted / metadata      | `colors.text.muted`     | `#5b6064` | `#a6aab0` |
| Links                 | `colors.text.link`      | `#0369a1` | `#5bc0ff` |
| Focus ring            | `colors.focus.ring`     | `#0369a1` | `#5bc0ff` |
| Subtle border         | `colors.border.subtle`  | `#e8ecf0` | `#262a2e` |
| Default border        | `colors.border.default` | `#d0d4d8` | `#3d4145` |
| Strong border         | `colors.border.strong`  | `#a0a4a8` | `#5a5e62` |
| Control border        | `colors.border.control` | `#73787c` | `#898e92` |

The muted and link values were retuned in the 2026-12-17 fix pass so every
text token reaches WCAG AA (4.5:1) on every neutral surface level; the focus
ring reaches 3:1. [app/ui/theme/contrast.test.ts](app/ui/theme/contrast.test.ts)
guards those pairs.

`colors.border.control` is the separate WCAG 1.4.11 boundary token for
controls: it reaches at least 3:1 against every neutral surface level in both
modes (`#73787c` measures 3.43–4.29:1 in light; `#898e92` measures 3.47–4.84:1
in dark). Use it for input/select/textarea boundaries, icon-only controls and
joined action-group edges, drop zones and selectable control cards. Keep
`border.subtle`/`border.default` for decorative surfaces (cards, panels, tables
and dividers) so those do not darken globally.

**Colour roles are not interchangeable.** `surface.dangerText` is for red text on
a neutral or tinted surface; `colors.action.danger.background` is a fill;
`colors.action.danger.foreground` is only for text placed on that solid fill;
`colors.action.danger.border` is for outlines and error borders. Do not use an
`action.*.background` token as a text colour.

### Brand and primary action

`colors.brand` is the single indigo source. `colors.action.primary` mirrors its
solid fill states (`app/ui/theme/contrast.test.ts` asserts the two groups stay
aligned), while `brand.accent` is the text-safe ink for accent text and icons.

| Role                 | Token                      | Light     | Dark      |
| -------------------- | -------------------------- | --------- | --------- |
| Text-safe accent     | `colors.brand.accent`      | `#4f46e5` | `#a5b4fc` |
| Text-safe hover      | `colors.brand.accentHover` | `#4338ca` | `#c7d2fe` |
| Solid fill           | `colors.brand.background`  | `#4f46e5` | `#818cf8` |
| Solid hover          | `brand.backgroundHover`    | `#4338ca` | `#a5b4fc` |
| Solid active         | `brand.backgroundActive`   | `#3730a3` | `#c7d2fe` |
| On solid             | `colors.brand.foreground`  | `#ffffff` | `#151515` |
| Solid border         | `colors.brand.border`      | `#4f46e5` | `#818cf8` |
| Tinted brand surface | `colors.brand.subtle`      | `#eef2ff` | `#25294a` |

Action groups (`colors.action.primary`, `.secondary`, `.danger`) carry
`background`, `backgroundHover`, `backgroundActive`, `foreground` and
`border`. The primary action is the indigo brand solid; the secondary action is
a light surface; the danger action is red. Every foreground/state pair and
brand accent pair is asserted by the contrast test. Success and warning are
sibling groups (`colors.success`, `colors.warning`).

Solid danger controls use the theme's danger action tokens. The outline danger
tone uses `surface.dangerText` for its label and `action.danger.border` for its
border, switching to the solid danger tokens on hover/active. Error banners may
use the solid danger fill with `action.danger.foreground`; inline field errors
use `surface.dangerText`.

Keep the brand and action roles distinct where the property is not a solid
control: use `brand.accent` for brand-coloured text/icons and `brand.subtle` for
tinted surfaces. Never use an `action.*.background` token as text colour (use
`brand.accent` or `surface.dangerText`).

### Status colour

| Role                         | Light                                                                                            | Dark                              |
| ---------------------------- | ------------------------------------------------------------------------------------------------ | --------------------------------- |
| Success fill / text / border | `#f0fdf4` / `#166534` / `#bbf7d0`                                                                | `#052e16` / `#86efac` / `#166534` |
| Warning fill / text / border | `#fef3c7` / `#92400e` / `#fde68a`                                                                | `#451a03` / `#fcd34d` / `#78350f` |
| Danger fill / text / border  | `surface.dangerBg` `#fef2f2` / `surface.dangerText` `#991b1b` / `surface.dangerBorder` `#fecaca` | `#3b1111` / `#fca5a5` / `#7f1d1d` |

## Typography

Both `fontFamily.sans` and `fontFamily.mono` currently resolve to **JetBrains
Mono**, the product voice. The landing page overrides to **Inter** for longer
prose and larger display headings. Treat that as a marketing-only choice until
the type-role decision in the open items is recorded.

| Token           | Size                |
| --------------- | ------------------- |
| `fontSize.xxxs` | 10px                |
| `fontSize.xxs`  | 11px                |
| `fontSize.xs`   | 12px                |
| `fontSize.sm`   | 13px                |
| `fontSize.md`   | 14px (body default) |
| `fontSize.lg`   | 16px                |
| `fontSize.xl`   | 20px                |
| `fontSize.xxl`  | 28px                |

Line heights: `tight` 1.25, `normal` 1.45, `relaxed` 1.65. Letter spacing:
`tight` -0.03em, `meta` 0.06em, `wide` 0.08em. Weights: 400/500/600/700.

- Prefer semantic hierarchy (page `h1`, section `h2`, card `h3`, label, meta)
  over choosing a size ad hoc. `PageSection`
  ([app/ui/page-primitives.tsx](app/ui/page-primitives.tsx)) owns the page
  header pattern.
- Use the `fontWeight` tokens rather than numeric literals.
- Do not add raw `fontSize`/`lineHeight` values to web UI components; migrate
  existing raw values when touching them. Print/PDF utilities are exempt.
- Dense 10–13px metadata is intentional, but it is only acceptable with the
  passing muted/secondary token values. Do not lighten them.

## Spacing, shape and elevation

| Group            | Values                                                                     |
| ---------------- | -------------------------------------------------------------------------- |
| `space`          | `none 0`, `px 1`, `xs 4`, `sm 8`, `md 12`, `lg 16`, `xl 24`, `xxl 32` (px) |
| `radius`         | `none 0`, `sm 4`, `md 8`, `lg 12`, `xl 16`, `full 9999` (px)               |
| `control.height` | `sm 28`, `md 32`, `lg 36` (px)                                             |
| `shadow`         | `xs`–`xl`, light and dark variants in `app/theme.tsx`                      |

Use the scale for padding, gaps and margins. The landing page and some older
nav/list rules still contain literal rem/px values; new product work should use
`theme.space`, `theme.radius`, `theme.shadow` and `theme.control`.

Layout conventions:

- The product `Layout` uses a 1200px maximum page width and centres the page;
  the marketing landing uses 1100px.
- Admin pages use the sidebar shell; the sidebar and breadcrumbs come from
  `app/ui/navigation.ts` and `app/ui/breadcrumbs.tsx`.
- Admin tables become labelled cards at 768px and below. The shared table rules
  live in [app/ui/mixins/admin-table.ts](app/ui/mixins/admin-table.ts).
- The primary nav collapses into the drawer below 900px.

Current media widths in the codebase are 420, 480, 560, 600, 640, 720, 768,
900, 960, 1024, 1100 and 1199px (some with matching `min-width` complements).
There is no breakpoint token module yet; new work should prefer 480/640/768/
900/1024/1200 and avoid adding another one-off width.

## Motion

- Use 120–200ms for state transitions; the common values are 120, 150, 180 and
  200ms. Animations that are decorative are reserved for the marketing surface.
- The global guard in [app/ui/document.tsx](app/ui/document.tsx) disables
  transitions and animations under `prefers-reduced-motion: reduce`. JavaScript
  motion checks `prefersReducedMotion()` before starting view transitions, and
  the cross-document `@view-transition` opt-in is inside the
  `prefers-reduced-motion: no-preference` media query.
- View Transitions are used for document-level auth/logout and links marked
  `data-rmx-document`; the admin lists grid ⇄ editor is the one scoped
  same-document transition. Do not add unnamed document transitions.
- **Implementation gotcha:** do not build critical text with a
  `background: linear-gradient(..., var(...))` + `background-clip: text`
  treatment. The post-hydration constructed stylesheet can drop the
  `background` declaration, leaving the text transparent. Use a solid token (as
  the landing hero now does), `light-dark()` literals, or a longhand
  `backgroundImage` and verify after hydration.

## Components and patterns

### Buttons and actions

- Use `button`/`buttonLink` from
  [app/ui/theme/button.ts](app/ui/theme/button.ts). The mixin emits
  `type="button"` on untyped native buttons; do not nest a button inside an
  anchor.
- Tones: `neutral`, `primary`, `secondary`, `ghost`, `danger`,
  `dangerOutline`; sizes: `md`, `lg`. The app owns the button CSS: `primary`
  reads `action.primary` (the indigo brand solid), `neutral`/`secondary` read
  `action.secondary`, `ghost` uses text/surface tokens, `danger` reads
  `action.danger`, and `dangerOutline` uses `surface.dangerText` plus
  `action.danger.border`. No upstream palette is layered underneath.
- The shared Button and custom action controls read the same `action.*` tokens,
  so `primary` has one visual role across native buttons, `buttonLink`s and
  bespoke controls.
- Text-labelled buttons keep their action-token fills and borders and rely on
  the visible label (which already meets AA text contrast) to identify the
  control. Do not add the neutral control border to primary/danger fills,
  segmented button groups or ghost buttons. Icon-only buttons and joined
  action groups do use `colors.border.control`, because their boundary is the
  only shape affordance.
- Use the action tokens for filled controls. Do not invent a new red/green
  button colour; use `danger`, `success`/`warning` surfaces, or a status badge.

### Forms and inputs

- Use the shared input mixin ([app/ui/mixins/input.ts](app/ui/mixins/input.ts)):
  `input.base`, `input.focus`, `input.error`. It uses `body` text sizing, the
  `colors.border.control` boundary, the focus ring and the muted placeholder
  token. Custom inputs, selects, textareas and clickable drop zones must use
  the same control-border token.
- Native checkboxes and radios keep their user-agent appearance (the WCAG
  1.4.11 user-agent exception), with `color-scheme` following the theme.
  Where a checked accent is set, it uses `focus.ring`, `success.foreground`,
  `action.primary.background` or `action.danger.border`; all of those clear 3:1
  against every neutral surface. Do not add `appearance: none` merely to
  recolour an unchecked border; the shared `control` token is for author-drawn
  boundaries.
- Field errors use `surface.dangerText`; error borders use
  `action.danger.border`. The error banner is a solid danger fill with
  `action.danger.foreground`.
- Keep the label, description and error associated with the control; error
  containers carry `role="alert"`. CSRF and pending-submit handling are part of
  the form pattern ([app/ui/auth-card.tsx](app/ui/auth-card.tsx),
  `PendingSubmitButton`).

### Shell, pages and navigation

- Product pages use `Layout` → `MainNav`, breadcrumb trail, page container and
  footer ([app/ui/layout.tsx](app/ui/layout.tsx)). Admin pages use the sidebar
  shell; admin nav labels come from
  [app/ui/navigation.ts](app/ui/navigation.ts).
- Use `PageSection` for a page title. `titleHidden` is only for a route where a
  visible breadcrumb title (or another visible heading) already names the page;
  do not remove the heading from the accessibility tree.
- The main nav carries the logo, section links, command palette, notification
  bell, session actions and theme toggle. The drawer is the mobile equivalent.
- The landing page is its own surface: `HomePage`, `HomeStyles` and the
  `--home-*` accent variables. Do not use its colours as product token values.

### Data grids and tables

- Build grids on [app/ui/mixins/admin-table.ts](app/ui/mixins/admin-table.ts):
  shared table, label, badge, row-action and empty/error states. Sort columns
  must be checked against a whitelist and button/action labels need accessible
  names.
- Admin tables switch to labelled cards below 768px. Keep the mobile row labels
  in sync with column headers.
- Page size is a user setting; preserve it through the shared page-size
  controls. Do not put unbounded row counts in a page.

### Feedback and overlays

- Flash banners use the success/danger surface tokens
  ([app/ui/layout.test.ts](app/ui/layout.test.ts) checks the danger banner).
  Toasts use the action-danger/success groups via the typed theme.
- The confirm dialog, command palette and lists dialogs use the overlay scrim
  token and shared focus treatment. They are portaled above the app content;
  keep the `isolation: isolate` content wrapper in the document shell.
- Empty states and loading/pending states are part of the component pattern;
  prefer `PendingSubmitButton`/disabled state over silent waits.

### Icons

Use the `RMX_01_GLYPHS` set through `Glyph` at
[app/ui/theme/glyph/glyph.tsx](app/ui/theme/glyph/glyph.tsx). Default strokes
are 1.5px; typical sizes are 14, 16, 18 and 20px. Icon-only buttons need an
`aria-label` and should keep the shared 28–32px control height; rows with
pointer/coarse input use a 44px target where the interaction requires it.

## Accessibility rules

1. Text and text-like labels reach **4.5:1**; focus indicators and meaningful
   non-text UI reach at least **3:1**. The theme's neutral, text, focus and
   action pairs are asserted by
   [app/ui/theme/contrast.test.ts](app/ui/theme/contrast.test.ts).
2. Never use `theme.colors.action.*.background` as a text colour. Use
   `theme.surface.dangerText` (or the appropriate `colors.text.*` token).
   `action.danger.foreground` is for text on a solid danger fill only.
3. Every interactive control has a visible focus state. Prefer
   `theme.colors.focus.ring`; do not remove an outline without adding an
   equivalent focus shadow/border.
4. Respect reduced motion in both CSS and JavaScript. The global guard and
   `prefersReducedMotion()` are the contract for new motion.
5. State is not communicated by colour alone — badges pair colour with text and
   icons. Error messages are in the document/accessible tree, not colour-only.
6. Form controls need a programmatic label; icon-only buttons need an
   `aria-label`. The app's document language is German (`<html lang="de">` in
   `app/ui/document.tsx`); the auth pages are still English. Treat that as an
   open content decision, not an excuse to add mixed-language copy.

## Content and language

- Product copy is German. The landing page is German; the auth screens and
  their breadcrumb labels are currently English under `lang="de"` — a known
  open issue in the audit.
- Use sentence case for headings and labels, not decorative title case.
- Error copy names what happened and the next action; do not expose raw
  database/technical messages. Keep messages short enough for the dense grid
  layout; longer explanations belong in a description or help panel.
- Keep showcase/demo labels (`TermineUI`, `Client-Test`, `/scroll-restoration`)
  visibly distinct from product destinations. ADR-007's showcase-surface
  decision still applies.

## Engineering rules and checks

- Use `theme.*` tokens in `css()` and inline styles. The conformance script
  rejects raw `var(--rmx-*)` and non-theme custom properties outside
  `app/ui/theme/`.
- Add a token to `contract.ts` and both `Theme`/`DarkTheme` values together;
  the runtime throws when a contract leaf or value is missing. Update
  [app/ui/theme/contrast.test.ts](app/ui/theme/contrast.test.ts) when a new
  token joins the tested text, brand or action groups.
- Keep indigo single-sourced in `app/theme.tsx` (`brand` + `action.primary`).
  Do not add hex indigo constants or local `--home-accent-indigo` variables in
  nav or marketing components.
- Raw colour literals are still present in print/PDF code, the marketing
  palette, demo fixtures and standalone 429/500 error HTML. Those are explicit
  exceptions; do not copy the pattern into product UI. Extending the
  conformance check to catch literals is an open decision.
- The 429/500 fallback pages use `light-dark()` and mirror the palette's
  text/surface values so they follow the OS scheme without loading the app
  shell.
- Run `npm run typecheck`, `npm run lint`, the contrast test and the affected
  browser tests when touching theme values or shared mixins. The repo's browser
  tests cover the theme toggle, view transitions, segmented buttons, toasts and
  password checklist.
- The development-only `/ui` gallery is the living component showcase
  (`README.md`). Add or update a `*.demo.tsx` when adding a reusable component.

## Open decisions

The 2026-12-17 controls pass resolved **control-border contrast** by adding
`colors.border.control` and migrating form boundaries and critical control
edges to it; see the audit for the button and native-checkbox decisions. The
following items remain open and are tracked in the audit:

- **Typography and locale.** 108 raw `fontSize` declarations, the un-tokenized
  Inter product/marketing split, inconsistent page-title/breadcrumb patterns,
  and English auth copy under `lang="de"` need a content/type pass.
- **Breakpoints and motion tokens.** Current breakpoints and durations are
  inlined; introduce small JS token modules rather than more one-offs.
- **Colour-literal guard.** Extend the conformance script (with explicit
  print/demo/marketing exceptions) so raw literals cannot keep entering
  product UI.
- **Theme toggle state.** The button always shows the moon glyph and a generic
  label; add a state-aware icon/label or `aria-pressed`.

The audit report contains the measurements, affected files and rationale behind
each item. The 2026-12-17 fix pass resolved the invisible gradient headline,
the text-token contrast failures, the danger-text/button cleanup, and the
contrast of the password checklist and fallback error pages. The follow-up
brand/action pass selected indigo as the single brand and primary-action accent,
added `colors.brand`, removed the legacy red and duplicate local indigo
palettes, and moved the shared Button onto the theme's `action.*` tokens. The
controls pass added `colors.border.control` for WCAG 1.4.11 boundaries without
darkening decorative borders.

## Where to look

- Tokens: [app/theme.tsx](app/theme.tsx),
  [app/ui/theme/contract.ts](app/ui/theme/contract.ts)
- Theme runtime and bootstrap: [app/ui/theme/runtime.ts](app/ui/theme/runtime.ts),
  [app/ui/theme-bootstrap.ts](app/ui/theme-bootstrap.ts)
- Document/theme rendering: [app/ui/document.tsx](app/ui/document.tsx)
- Tokens in components: `app/ui/theme/button.ts`, `app/ui/mixins/input.ts`,
  [app/ui/mixins/admin-table.ts](app/ui/mixins/admin-table.ts),
  [app/ui/page-primitives.tsx](app/ui/page-primitives.tsx)
- Marketing surface: [app/ui/scaffold-home-page.tsx](app/ui/scaffold-home-page.tsx),
  [app/ui/home-colors.ts](app/ui/home-colors.ts),
  [app/ui/home-styles.tsx](app/ui/home-styles.tsx)
- Guard: [scripts/check-theme-conformance.ts](scripts/check-theme-conformance.ts)
- Contrast test: [app/ui/theme/contrast.test.ts](app/ui/theme/contrast.test.ts)
- Gallery: `/ui` (development/test only)
- Audit: [docs/design-system-audit-2026-12-17.md](docs/design-system-audit-2026-12-17.md)
