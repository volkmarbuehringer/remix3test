# newapp design system

Status: **active (2026-12-18)**. This is the contributor guide for visual and
interaction decisions. The audit that motivated the 2026-12-17 pass, including
its full measurements, is
[docs/design-system-audit-2026-12-17.md](docs/design-system-audit-2026-12-17.md);
the 2026-12-18 follow-up resolved its remaining open items.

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
  the theme, not a local palette, and the Inter stack is the
  `fontFamily.display` token.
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
rejects both, rejects raw `#hex`/`rgb()`/`rgba()`/`hsl()` literals, and rejects
raw `font-size`/`fontSize` and radius literals in unallowlisted TS/CSS files.
The allowlist in that script is limited to the
theme value file, the marketing palette, print/PDF utilities, the `/ui`
gallery demo CSS, scroll-restoration showcase fixtures, standalone 429/500
error HTML and tests/demos — each entry has a reason.

Media queries and motion timings cannot use the CSS-variable theme contract:
breakpoints live in [app/ui/theme/breakpoints.ts](app/ui/theme/breakpoints.ts)
(`media.lower.*` / `media.higher.*` computed keys), and UI transition
durations/easings live in [app/ui/theme/motion.ts](app/ui/theme/motion.ts).
Use the preferred breakpoint scale (`xs 480`, `sm 640`, `md 768`, `lg 900`,
`xl 1024`, `xxl 1200`) and the motion tokens (`fast 120ms`, `base 150ms`,
`emphasis 180ms`, `slow 200ms`). Decorative keyframe durations on the landing,
SSE pulse and thinking dots stay local to their keyframes.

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

The product voice is **JetBrains Mono** (`fontFamily.sans` and `fontFamily.mono`,
both resolved through the theme). The landing page uses **Inter** through the
explicit `fontFamily.display` token for its larger marketing headings and prose;
both typefaces are now tokenised rather than hardcoded in components.

| Token                | Size                |
| -------------------- | ------------------- |
| `fontSize.xxxs`      | 10px                |
| `fontSize.xxs`       | 11px                |
| `fontSize.xs`        | 12px                |
| `fontSize.sm`        | 13px                |
| `fontSize.md`        | 14px (body default) |
| `fontSize.lg`        | 16px                |
| `fontSize.xl`        | 20px                |
| `fontSize.xxl`       | 28px                |
| `fontSize.displaySm` | 36px (marketing)    |
| `fontSize.displayMd` | 48px (marketing)    |

Line heights: `none` 1, `tight` 1.25, `normal` 1.45, `relaxed` 1.65. Letter
spacing: `tight` -0.03em, `normal` 0, `meta` 0.06em, `wide` 0.08em. Weights:
400/500/600/700.

- Prefer semantic hierarchy (page `h1`, section `h2`, card `h3`, label, meta)
  over choosing a size ad hoc. `PageSection`
  ([app/ui/page-primitives.tsx](app/ui/page-primitives.tsx)) owns the page
  header pattern and always renders its title as a visible `h1`. Every product
  route renders a single visible `h1`; data-grid pages put `table.title` on an
  `h1` (20px/600), the dashboard title matches that 20px/600 weight, and
  standalone auth/customer-chat surfaces keep their 28px heading.
- Use the `fontWeight`, `fontSize` and `lineHeight` tokens rather than numeric
  or rem literals. Existing app UI and marketing declarations were migrated to
  the tokens; print/PDF utilities are the explicit exception (PDFKit uses point
  sizes).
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
nav/list rules still contain literal rem/px spacing values; new product work
should use `theme.space`, `theme.radius`, `theme.shadow` and `theme.control`.
Typography and radius literals are now rejected by the conformance guard, so a
new size or corner must use a token or extend the theme.

Layout conventions:

- The product `Layout` uses a 1200px maximum page width and centres the page;
  the marketing landing uses 1100px.
- Admin pages use the sidebar shell; the sidebar and breadcrumbs come from
  `app/ui/navigation.ts` and `app/ui/breadcrumbs.tsx`.
- Admin tables become labelled cards at 768px and below. The shared table rules
  live in [app/ui/mixins/admin-table.ts](app/ui/mixins/admin-table.ts). Stacked
  cards drop the outer table frame so each row is a single bordered surface.
- Inline edit/create panels that share a row with a grid drop repeated
  identity/timestamp columns, use a compact table floor instead of horizontal
  scroll, and stack above the grid below 1200px so the opened panel is visible.
- The week calendar derives its header and body column tracks from the same
  visible-day count; do not add a fixed seven-column default to the base styles.
- The primary nav collapses into the drawer below 900px.

All app-authored media queries now consume
`app/ui/theme/breakpoints.ts` (`media.lower.*` / `media.higher.*`) on the
480/640/768/900/1024/1200 scale, plus the `hoverNoneOrLower.xxl` composite for
the <=1199px/coarse-pointer complement to `hoverHigher.xxl`. Avoid adding a
one-off width instead of extending the breakpoint tokens.

## Motion

- Use 120–200ms for state transitions through
  [app/ui/theme/motion.ts](app/ui/theme/motion.ts): `fast` 120ms, `base` 150ms,
  `emphasis` 180ms, `slow` 200ms, with `standard`/`out`/`in` easing tokens. The
  common UI transition rules use these tokens; long pulse/float/thinking-dot
  keyframe durations stay local to those decorative animations.
- The global guard in [app/ui/document.tsx](app/ui/document.tsx) disables
  transitions and animations under `prefers-reduced-motion: reduce`. JavaScript
  motion checks `prefersReducedMotion()` before starting view transitions, and
  the cross-document `@view-transition` opt-in is inside the
  `prefers-reduced-motion: no-preference` media query.
- View Transitions are used for document-level auth/logout and links marked
  `data-rmx-document`; the admin lists grid ⇄ editor is the one scoped
  same-document transition. Do not add unnamed document transitions.
- **Implementation gotcha (fixed in #12598):** pins before `1e4551f6` could
  drop a `var()` gradient `background` declaration during stylesheet adoption,
  leaving `background-clip: text` transparent after hydration. The runtime now
  preserves the raw declarations; the landing hero still uses a solid token by
  design. If gradient-clipped text is introduced, verify its computed
  `backgroundImage` after client boot.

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
- The context-menu wrapper ([app/ui/theme/menu/style-values.ts](app/ui/theme/menu/style-values.ts))
  derives every value from the theme contract too, so menus use the same brand,
  danger and neutral tokens instead of a second palette.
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
- Use `PageSection` for every page-title header. Its `h1` is always visible
  (the former `titleHidden` mode was removed in the 2026-12-18 pass, including
  the Verwaltung grids and settings); the breadcrumb remains navigation context.
- The main nav carries the logo, section links, command palette, notification
  bell, session actions and theme toggle. The drawer is the mobile equivalent.
- Every full-document shell uses the shared `AppFooter`
  ([app/ui/app-footer.tsx](app/ui/app-footer.tsx)): copyright left, legal and
  contact links centre, and real utilities right (command-palette trigger; the
  `surface="app"` variant also adds “Nach oben” for the bounded page scroller).
  Keep it one compact row on desktop and let it wrap at <=768px. Do not add
  bespoke footers, duplicate the main nav, or put admin destinations there.
- The theme toggle is a state-aware pressed control: `aria-label="Dunkelmodus"`,
  `aria-pressed` reflects the active mode, and the glyph switches between `sun`
  (light) and `moon` (dark) after hydration; its tooltip is
  “Dunkelmodus umschalten”. It follows OS preference changes when no explicit
  choice is stored.
- The forbidden page, 429/500 fallbacks, auth pages and product copy are German
  under `<html lang="de">`; keep new copy in the same language.
- The landing page is its own surface: `HomePage`, `HomeStyles` and the
  `--home-*` accent variables. Do not use its colours as product token values.

### Agent chat surfaces

- Server-rendered assistant messages use
  [app/ui/markdown-text.tsx](app/ui/markdown-text.tsx); streamed assistant
  content uses `renderMarkdownToDom` from
  [app/assets/streams/public/markdown-dom.ts](app/assets/streams/public/markdown-dom.ts).
  User and error content stays plain text. Do not write `textContent` directly
  for assistant replies.
- Chat composer textareas use the shared focus ring (`borderColor` +
  `boxShadow: 0 0 0 2px focus.ring`); `outline: none` without a replacement is
  not allowed. The centered customer chat keeps its log at
  `min(45vh, 26rem)` so the composer stays inside a 900px-tall viewport.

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
   `aria-label`. The app's document language and product/auth copy are German
   (`<html lang="de">` in `app/ui/document.tsx`); keep new copy in German and do
   not add mixed-language copy.

## Content and language

- Product copy is German, including the auth screens, breadcrumbs, 403 page and
  standalone error pages, under `<html lang="de">`. Use sentence case for
  headings and labels, not decorative title case.
- Error copy names what happened and the next action; do not expose raw
  database/technical messages. Keep messages short enough for the dense grid
  layout; longer explanations belong in a description or help panel.
- Keep showcase/demo labels (`TermineUI`, `Client-Test`, `/scroll-restoration`)
  visibly distinct from product destinations. ADR-007's showcase-surface
  decision still applies.

## Engineering rules and checks

- Use `theme.*` tokens in `css()` and inline styles. The conformance script
  rejects raw `var(--rmx-*)` and non-theme custom properties outside
  `app/ui/theme/`, plus raw colour, typography and radius literals in
  unallowlisted TS/CSS files.
- Add a token to `contract.ts` and both `Theme`/`DarkTheme` values together;
  the runtime throws when a contract leaf or value is missing. Update
  [app/ui/theme/contrast.test.ts](app/ui/theme/contrast.test.ts) when a new
  token joins the tested text, brand or action groups.
- Keep indigo single-sourced in `app/theme.tsx` (`brand` + `action.primary`).
  Do not add hex indigo constants or local `--home-accent-indigo` variables in
  nav or marketing components.
- Raw colour, `font-size`/`fontSize`, and radius literals outside the theme are
  rejected by `scripts/check-theme-conformance.ts` for `.ts`, `.tsx` and `.css`
  files. The allowlist is explicit: print/PDF code, the marketing palette, demo
  fixtures, standalone 429/500 error HTML and tests/demos. Do not copy an
  allowlisted pattern into product UI.
- Do not combine a `var()`-valued shorthand (`padding`, `margin`, `border`,
  `borderRadius`, `background`, `gap`, …) with a later overlapping longhand in
  the same `css()` descriptor. SSR rules are re-serialized through CSSOM when
  the client adopts them, and Chromium drops the shorthand's untouched sides
  (for example `padding: 0 var(--x); padding-top: var(--y)` hydrates with zero
  left/right padding). Spell out the physical longhands instead; literal
  shorthands such as `border: 0` are safe.
- The 429/500 fallback pages use `light-dark()` and mirror the palette's
  text/surface values so they follow the OS scheme without loading the app
  shell.
- Run `npm run typecheck`, `npm run lint`, the contrast test and the affected
  browser tests when touching theme values or shared mixins. The repo's browser
  tests cover the theme toggle, view transitions, segmented buttons, toasts and
  password checklist.
- The development-only `/ui` gallery is the living component showcase
  (`README.md`). Add or update a `*.demo.tsx` when adding a reusable component;
  [app/ui/theme/foundations.demo.tsx](app/ui/theme/foundations.demo.tsx) shows
  the colour roles, typography scale, spacing, radii, control heights and form
  states from the token contract.

## Open decisions

The 2026-12-17 audit, its 2026-12-18 follow-up and the 2026-12-18 post-fix
audit pass closed the earlier open items:

- **Typography and locale:** raw UI type declarations were migrated to theme
  tokens, Inter is `fontFamily.display`, the marketing display sizes are
  `displaySm`/`displayMd`, every product route now renders one visible `h1`
  (`PageSection` or `table.title`; dashboard weight aligned to 20px/600), and
  product copy including the SSE connection status is German under `lang="de"`.
- **Breakpoints and motion:** `app/ui/theme/breakpoints.ts` and
  `app/ui/theme/motion.ts` hold the breakpoint scale and UI motion tokens; all
  app-authored media queries use the breakpoint tokens (including the
  `hoverNoneOrLower.xxl` complement) and landing mockup transitions use the
  motion tokens. Decorative keyframe durations stay local by design.
- **Colour-literal guard:** the conformance check rejects unallowlisted
  colour, typography and radius literals across CSS and includes
  `app/ui/theme/menu/`; the context-menu wrapper uses theme tokens.
- **Theme toggle state:** the toggle exposes `aria-pressed`, a state-neutral
  German accessible name, a `sun`/`moon` state glyph and follows OS changes.
- **Agent chat:** assistant replies render Markdown in both server and stream
  paths, composer textareas have visible focus rings, and the centered customer
  chat keeps its composer inside a 900px-tall viewport.
- **Gallery and accessibility:** `/ui` includes the design-foundations demo;
  mobile row actions and segmented tabs meet the 44px coarse-pointer target.

There are no open design-system decisions from the 2026-12-17 audit. Future
token additions should still be added to `contract.ts` and both theme values
together, and raw values should only be added through the documented
print/marketing/showcase/standalone-error exemptions. Some older spacing
literals outside the guarded categories may still be migrated to `theme.space`
when touched.

## Where to look

- Tokens: [app/theme.tsx](app/theme.tsx),
  [app/ui/theme/contract.ts](app/ui/theme/contract.ts)
- Breakpoints and motion: [app/ui/theme/breakpoints.ts](app/ui/theme/breakpoints.ts),
  [app/ui/theme/motion.ts](app/ui/theme/motion.ts)
- Theme runtime and bootstrap: [app/ui/theme/runtime.ts](app/ui/theme/runtime.ts),
  [app/ui/theme-bootstrap.ts](app/ui/theme-bootstrap.ts)
- Document/theme rendering: [app/ui/document.tsx](app/ui/document.tsx)
- Shared footer: [app/ui/app-footer.tsx](app/ui/app-footer.tsx),
  [app/ui/footer-styles.ts](app/ui/footer-styles.ts),
  [app/ui/footer-back-to-top.browser.tsx](app/ui/footer-back-to-top.browser.tsx)
- Tokens in components: `app/ui/theme/button.ts`, `app/ui/mixins/input.ts`,
  [app/ui/mixins/admin-table.ts](app/ui/mixins/admin-table.ts),
  [app/ui/page-primitives.tsx](app/ui/page-primitives.tsx),
  [app/ui/theme/menu/style-values.ts](app/ui/theme/menu/style-values.ts)
- Marketing surface: [app/ui/scaffold-home-page.tsx](app/ui/scaffold-home-page.tsx),
  [app/ui/home-colors.ts](app/ui/home-colors.ts),
  [app/ui/home-styles.tsx](app/ui/home-styles.tsx)
- Guard: [scripts/check-theme-conformance.ts](scripts/check-theme-conformance.ts)
- Contrast test: [app/ui/theme/contrast.test.ts](app/ui/theme/contrast.test.ts)
- Gallery: `/ui` (development/test only)
- Audit: [docs/design-system-audit-2026-12-17.md](docs/design-system-audit-2026-12-17.md)
