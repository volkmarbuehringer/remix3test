# Design system audit — 2026-12-17

Scope: the typed theme and token contract (`app/theme.tsx`, `app/ui/theme/`), the
shared UI primitives, every `css()` mixin that bypasses them, the style-related
scripts, and the rendered pages. The running app at `http://localhost:44100` was
captured with Playwright at 1440×900 and 390×844 in light and dark mode (`/`,
`/auth/login`, `/ui`, `/scroll-restoration`, 404, `/admin`, `/admin/users`,
`/admin/lists`, `/admin/uploads`, `/lists`, `/verwaltung`, `/settings`,
`/appointments/new`, `/appointment`). Screenshots and the helper scripts are in
`tmp/design-audit/` (gitignored).

Method: source and docs read; computed styles and the post-hydration constructed
stylesheet inspected for style loss; WCAG 2.x relative-luminance contrast
calculated from the actual token values; token usage counted with grep. This is
not a screen-reader or full WCAG conformance audit.

> **Fix pass (2026-12-17).** The P0 hero bug, the P1 text-token contrast
> failures, the danger-text/danger-button cleanup and the password/error-page
> contrast issues were fixed after this audit. The brand/action consolidation
> was completed in the [brand/action follow-up](#brandaction-fix-pass--2026-12-17-follow-up),
> and the control-border contrast decision was completed in the
> [control-border follow-up](#control-border-fix-pass--2026-12-17-follow-up);
> the P2/P3 items were then resolved in the subsequent dated follow-ups; see the
> [fix pass](#fix-pass--2026-12-17) below and [DESIGN.md](../DESIGN.md) for the
> contributor guide.

## Verdict

**Overall 6.5/10.** The product interior is more considered than that average
suggests: there is a real typed contract, a complete light/dark pair, a
self-hosted font stack, sensible geometry tokens, and mostly disciplined use of
them. The theme is not, however, the single source of truth for the _brand_:
the declared brand accent is red and unused, the visible brand is indigo, the
shared button uses a third (upstream) palette, and the app's primary action
tokens are slate. The biggest user-facing risk is not the palette split but
contrast: the `text.muted`, light `text.link`/`focus.ring`, and danger-as-text
values fail WCAG AA at high usage counts. One headline line on the landing page
is invisible after hydration.

| Dimension             | Score | Main evidence                                                                                                       |
| --------------------- | ----- | ------------------------------------------------------------------------------------------------------------------- |
| Color consistency     | 5/10  | Three primaries visible at once; dead red brand tokens; duplicate indigo palettes; hardcoded status/error pages.    |
| Typography hierarchy  | 7/10  | Clear scale and mono identity, but 108 raw `fontSize` declarations, two un-tokenized typefaces, uneven page titles. |
| Spacing rhythm        | 7/10  | 576 `theme.space` uses; home and nav still use ad-hoc rem/px values and there are no breakpoint tokens.             |
| Component consistency | 6/10  | Shared Button/Input/Table exist; two button implementations, three primary tones, fixed theme-toggle glyph.         |
| Responsive behavior   | 8/10  | Mobile nav, grid-to-card table layout, 44px touch rules and responsive tests all work; 16 un-tokenized breakpoints. |
| Dark mode             | 8/10  | Complete token pairs, no-flash bootstrap, cookie + OS preference, good dark screenshots; 429/500 pages stay light.  |
| Animation             | 7/10  | Purposeful app motion, global reduced-motion guard and JS checks; animated gradient/pulse/float on the landing.     |
| Accessibility         | 4/10  | Systemic text contrast failures, weak focus ring, danger text/button failures, low-contrast borders.                |
| Information density   | 7/10  | Dense admin console is coherent; 10–12px metadata plus failing contrast makes density expensive.                    |
| Polish                | 6/10  | Strong loading/empty/toast/dialog states, but invisible hero line, mixed-language auth, breadcrumb-as-title pages.  |

## Findings

| #   | Severity | Finding                                                                                                           |
| --- | -------- | ----------------------------------------------------------------------------------------------------------------- |
| 1   | **P0**   | The second line of the landing-page hero is invisible after hydration.                                            |
| 2   | **P1**   | Contrast tokens fail WCAG AA systemically (`muted`, light `link`/`focus`, danger text/buttons).                   |
| 3   | **P1**   | Brand and primary-action colors have three sources of truth and no single visible primary.                        |
| 4   | P2       | Typography, page-title hierarchy and locale drift (Inter vs mono, raw sizes, English auth under `lang=de`).       |
| 5   | P2       | No breakpoint or motion tokens; 16 breakpoints and 15 duration values are inlined.                                |
| 6   | P2       | The conformance guard catches `var()` references but not raw colors; error pages and widgets bypass dark mode.    |
| 7   | P3       | Design-system docs and the `/ui` gallery are not foundations-level; a stale bookstore spec is the only token doc. |
| 8   | P3       | Theme toggle shows a permanent moon glyph and a generic label; state is not announced.                            |

---

### P0 — the landing hero's second line is invisible after hydration

The `h1` on `/` renders two lines: “Verwaltung,” and a gradient span “die
begeistert” ([app/ui/scaffold-home-page.tsx:31-35](../app/ui/scaffold-home-page.tsx#L31-L35)).
The gradient rule lives at
[app/ui/scaffold-home-page.tsx:320-327](../app/ui/scaffold-home-page.tsx#L320-L327):

```ts
background: `linear-gradient(135deg, ${accentText.indigo}, ${accentText.indigoSoft}, ${accentText.amber})`,
WebkitBackgroundClip: 'text',
WebkitTextFillColor: 'transparent',
backgroundClip: 'text',
```

The server-rendered stylesheet contains the declaration. After client boot, the
style is re-adopted into a constructed stylesheet and the **`background`
declaration is missing**; the resulting computed style is
`-webkit-text-fill-color: transparent` + `background-clip: text` +
`background-image: none`, so the text paints nothing. The same gradient works
when set as an inline style, and all three `--home-accent-*` variables are
present on the span. The other `var()` backgrounds I inspected (article cards,
the sidebar) survive; the
other gradient with theme variables
([app/ui/lazy-frame.demo.tsx:94](../app/ui/lazy-frame.demo.tsx#L94)) should be
checked for the same pattern. This is reproducible in both themes and at
390px (`home-light-desktop.png`, `home-dark-desktop.png`,
`home-light-mobile.png`).

Fix: do not rely on a `background` shorthand whose gradient contains `var()`
under this style-adoption path. Use literal/`light-dark()` color stops (the
browser floor supports `light-dark()`) or the longhand `backgroundImage`, and
verify `getComputedStyle(span).backgroundImage` after hydration. Removing the
gradient (see the AI-slop section) fixes this and the aesthetic issue at once.
Add a browser test that asserts the line is painted after hydration.

### P1 — contrast tokens fail WCAG AA

Measured against the actual token pairs (light surface set `lvl0`–`lvl4`,
normal-text threshold 4.5:1, non-text UI threshold 3:1):

| Pair / use                                       | Light (lvl0 → lvl4)                             | Dark (lvl0 → lvl4)            | Impact                                                        |
| ------------------------------------------------ | ----------------------------------------------- | ----------------------------- | ------------------------------------------------------------- |
| `theme.colors.text.muted` on surface levels      | **2.79 → 2.23**                                 | **2.30 → 3.21**               | 181 call sites; mostly 10–12px metadata, placeholders, footer |
| `theme.colors.text.link` on surface levels       | **2.41 → 1.92**                                 | 5.69 → 7.95                   | 6 direct uses, including markdown and content links           |
| `theme.colors.focus.ring` on surface levels      | **2.41 → 1.92**                                 | 5.69 → 7.95                   | 66 uses; below the 3:1 focus-indicator contrast               |
| `action.danger.background` used as **text**      | 4.64 → **3.71**                                 | **3.05 → 4.25**               | ~20 sites; the wrong token for text                           |
| Danger button states (`foreground`/`background`) | theme 4.28; hardcoded base 4.83, hover **3.76** | **4.25**                      | Fails at least one state; hardcoded style ignores dark tokens |
| `border.default` / `border.subtle` on surfaces   | **1.00–1.43**                                   | **1.00–1.56**                 | Inputs/tables rely on ~1.4:1 boundaries                       |
| Password checklist (`#16a34a` / `#6b7280`)       | green **3.17**, gray 4.65                       | green **3.48**, gray **2.37** | 12px hardcoded text; should be success/muted tokens           |

Where these come from:

- The light token values are [app/theme.tsx:30-38](../app/theme.tsx#L30-L38);
  the dark values are [app/theme.tsx:179-187](../app/theme.tsx#L179-L187).
- The repeated `text.muted` and danger-as-text uses include
  [app/ui/auth-card.tsx:93-99](../app/ui/auth-card.tsx#L93-L99),
  [app/ui/auth-card.tsx:145-147](../app/ui/auth-card.tsx#L145-L147),
  the delete menu items ([app/actions/client/public/clients-context-menu.tsx:46](../app/actions/client/public/clients-context-menu.tsx#L46))
  and [app/ui/mixins/admin-table.ts:312](../app/ui/mixins/admin-table.ts#L312).
- The shared danger button hardcodes its palette in
  [app/ui/theme/button.ts:75-89](../app/ui/theme/button.ts#L75-L89). Its own
  outline-tone comment records “~3.1:1 (dark) / ~4.6:1 (light)” at
  [app/ui/theme/button.ts:104-113](../app/ui/theme/button.ts#L104-L113) — the
  dark value is below AA, and the light value falls to 3.71 on higher surfaces.
- Inputs use `border.default` and `text.muted` placeholders in
  [app/ui/mixins/input.ts:4-30](../app/ui/mixins/input.ts#L4-L30).
- The password checklist colors are hardcoded at
  [app/ui/password-complexity.browser.tsx:34-35](../app/ui/password-complexity.browser.tsx#L34-L35).

The landing's _own_ text-safe variables pass AA — indigo 6.05/5.75, amber
4.83/7.95, emerald 5.27/7.52, muted 5.56/4.89 on `lvl0`
([app/ui/home-colors.ts:1-20](../app/ui/home-colors.ts#L1-L20),
[app/ui/home-styles.tsx:11-24](../app/ui/home-styles.tsx#L11-L24)). That
approach should be reused for the product tokens.

Recommended fix direction:

- Retune the tokens rather than chasing 181 call sites. The light muted value
  needs to land at ≥4.5:1 on every surface it appears on (`lvl4` is the hardest
  in the light set); because `lvl0`–`lvl4` are very close, there is little room
  between `secondary` and `muted`. Either use `secondary` for small metadata and
  reserve `muted` for large/decorative text, or reduce the surface ramp while
  darkening the text ramp.
- Use a darker light-mode blue for link + focus; `#0369a1` measures 5.71 on
  `lvl0` and 4.56 on `lvl4` (candidate, not a mandate). The dark link/focus
  values already pass.
- Use the existing `surface.dangerText` values for danger text
  ([app/theme.tsx:59-65](../app/theme.tsx#L59-L65) light and
  [app/theme.tsx:208-214](../app/theme.tsx#L208-L214) dark, 7.99/6.04 on
  `lvl0`), or promote them to a semantic `colors.feedback.danger.text` token.
  Replace the ~20 `action.danger.background`-as-text sites.
- Set a danger-button foreground/background pair that passes in default, hover,
  active and both themes; the hardcoded `dangerStyle` is not theme-aware.
- Treat the shared input boundary as a design decision: all border tokens are
  below the 3:1 non-text threshold, so either add a stronger control-border
  token or document why the label/background makes the boundary perceivable.
- Add a token-pair contrast test to CI so these ratios cannot regress.

### P1 — brand and primary-action colors have three sources of truth

The theme defines a brand accent in red (`#c73d2a` / `#d64d3a`) at
[app/theme.tsx:5-8](../app/theme.tsx#L5-L8) and
[app/theme.tsx:40-42](../app/theme.tsx#L40-L42), with a dark counterpart at
[app/theme.tsx:189-191](../app/theme.tsx#L189-L191). No application code reads
`theme.colors.brand.*` — it is dead tokens as far as the rendered product is
concerned. The visible brand is indigo:

- The logo is an indigo gradient and the primary nav CTA uses `indigo[600]` in
  [app/ui/main-nav.tsx:17-21](../app/ui/main-nav.tsx#L17-L21) and
  [app/ui/main-nav.tsx:383](../app/ui/main-nav.tsx#L383).
- The landing imports a second indigo palette in
  [app/ui/home-colors.ts:1-20](../app/ui/home-colors.ts#L1-L20) and repeats its
  dark-mode values in [app/ui/home-styles.tsx:11-24](../app/ui/home-styles.tsx#L11-L24).
  Its comment says the landing stays “visually distinct from the app chrome”.
- The theme's primary action is slate (`#475569` light / `#64748b` dark), while
  the shared button wraps upstream's `light-dark(#101010, #ececec)` primary
  ([app/ui/theme/upstream-button.ts:113-155](../app/ui/theme/upstream-button.ts#L113-L155))
  and hardcodes the danger palette.

One admin screen therefore shows a purple “Neuer Termin” CTA, a slate active
filter/“Suchen” (theme `action.primary`), and a near-black “Neu anlegen”
(upstream primary) — computed in the rendered admin page as `rgb(79,70,229)`,
`rgb(71,85,105)` and `rgb(16,16,16)`. “Primary” is not an identifiable role.

Decide the brand and make it single-sourced:

- If indigo is the brand, put it under `theme.colors.brand`/`action` (replacing
  the red values), make the logo/nav/landing read those tokens, and make the
  shared Button consume the theme's action tokens instead of its own palette.
  Remove the local `indigo` constants and duplicate CSS variables.
- If the product's red/slate/mono identity is the brand, bring the landing and
  nav back to it; otherwise record the marketing surface as a deliberate second
  theme with its own token file and name.
- Do not leave `brand` tokens with no consumers: either use them or remove them.

### P2 — typography, page-title hierarchy and locale

- **Raw sizes bypass the scale.** 108 `fontSize:` declarations outside
  `app/theme.tsx` and the landing use literals or `rem` values; the set includes
  print templates and demos. Examples:
  [app/ui/mixins/admin-table.ts:203](../app/ui/mixins/admin-table.ts#L203)
  `0.7rem`, [app/assets/error-card.browser.tsx:63](../app/assets/error-card.browser.tsx#L63)
  `12px`, and the agent-chat forms. The theme has eight sizes but no semantic
  heading/body/caption styles; the raw rem sizes scale with the root font size
  while the token `px` sizes do not, so text-resize behavior is inconsistent.
- **Two typefaces, one not tokenized.** Both `fontFamily.sans` and
  `fontFamily.mono` resolve to JetBrains Mono
  ([app/theme.tsx:104-107](../app/theme.tsx#L104-L107)), while the landing
  hardcodes Inter at
  [app/ui/scaffold-home-page.tsx:247](../app/ui/scaffold-home-page.tsx#L247).
  The dual voice (technical mono product, readable sans marketing) may be
  deliberate, but the shared tokens cannot express it. Add an explicit
  display/body font role or use one family.
- **Page titles are not systematic.** Admin pages show a large title; the
  settings route hides its `h1` (`titleHidden` at
  [app/actions/settings/controller.tsx:438-443](../app/actions/settings/controller.tsx#L438-L443))
  and relies on the breadcrumb; auth pages show a breadcrumb “Login” above a
  separate card `h1` “Sign in to newapp”. `PageSection`'s `titleHidden` contract
  says it should be used only when an equivalent visible title exists
  ([app/ui/page-primitives.tsx:9-12](../app/ui/page-primitives.tsx#L9-L12)).
  Pick one visible page-title pattern per route type.
- **Locale is mixed under a German document.** `<html lang="de">` at
  [app/ui/document.tsx:75](../app/ui/document.tsx#L75), but the auth pages are
  English ([app/actions/auth/pages.tsx:58-102](../app/actions/auth/pages.tsx#L58-L102))
  and the breadcrumb labels are English
  ([app/ui/navigation.ts:77-78](../app/ui/navigation.ts#L77-L78)). This fails
  the language-of-page expectation for assistive tech and makes the auth flow
  feel like a different product. Localize it or set `lang="en"` for those
  routes and translate their breadcrumbs.

### P2 — no breakpoint or motion tokens

The contract has no breakpoint or motion groups
([app/ui/theme/contract.ts:20-60](../app/ui/theme/contract.ts#L20-L60)). The
app uses 16 distinct media-query widths (`768px` ×48, `900px` ×15, `720px`
×11, `1100px` ×6, `960px` ×5, `1199px` ×5, `1024px` ×4, then one-off values
down to `420px`). Animation/transition durations are similarly ad hoc:
`150ms` ×22, `0.2s` ×9, `0.15s` ×8, `200ms` ×6, `120ms` ×5, plus `400ms`,
`1s`, `1.5s`, `2s`, `5s`, `6s`. Responsive behavior in the captured pages is
good, and the global reduced-motion guard
([app/ui/document.tsx:159-169](../app/ui/document.tsx#L159-L169)) plus the
landing's own guard do their job; this is a systemization gap, not a behavior
failure.

Add a small non-CSS token module (media queries cannot reference custom
properties as breakpoints) with named breakpoints and motion duration/easing
tokens, then migrate the hot rules. A sane target is 4–5 breakpoints and 3–4
durations.

### P2 — the conformance guard misses the colors that actually drift

[scripts/check-theme-conformance.ts:9-14](../scripts/check-theme-conformance.ts#L9-L14)
only rejects raw `var(--rmx-*)` and non-theme `var(--*)` references. It never
looks for `#hex`, `rgb()`/`rgba()`/`hsl()`; it skips the whole `app/ui/theme/`
directory (`:20`) and `app/theme.tsx` (`:30`), which is how
[app/ui/theme/button.ts:75-89](../app/ui/theme/button.ts#L75-L89) can hardcode
reds while the guard reports OK.

Shipped UI that still owns literal palettes:

- **Error pages:** the 429 response at
  [app/middleware/global-rate-limit.ts:60-92](../app/middleware/global-rate-limit.ts#L60-L92)
  and the 500 fallback at
  [app/utils/server-handler.ts:37-64](../app/utils/server-handler.ts#L37-L64)
  are complete HTML documents with the light palette only; in dark mode they
  flash a white page.
- **State widgets:** password checklist colors
  ([app/ui/password-complexity.browser.tsx:34-35](../app/ui/password-complexity.browser.tsx#L34-L35)),
  connection status dots
  ([app/ui/connection-indicator.browser.tsx:145-151](../app/ui/connection-indicator.browser.tsx#L145-L151)),
  and the appointment grid's semantic columns
  ([app/ui/appointment-grid-styles.ts:155-157](../app/ui/appointment-grid-styles.ts#L155-L157)).
- **Overlays:** the confirm dialog and command palette hardcode
  `rgba(0,0,0,0.4/0.45)` instead of the theme's
  `colors.overlay.scrim` ([app/ui/confirm-delete.browser.tsx:79](../app/ui/confirm-delete.browser.tsx#L79),
  [app/ui/command-palette-dialog.browser.tsx:16](../app/ui/command-palette-dialog.browser.tsx#L16)).
- **A divider:** [app/actions/admin/uploads/uploads-grid-css.ts:547](../app/actions/admin/uploads/uploads-grid-css.ts#L547)
  uses `rgba(255,255,255,0.3)` on a joined button.

Extend the lint to flag color literals outside the theme with an explicit
allowlist for print/PDF, demos and the marketing palette; or add a stylelint
rule alongside oxlint. Convert the error pages to the theme/`light-dark()`
palette and make them follow `color-scheme`. This guard is a good first line —
it just needs to cover the failure mode that is actually happening.

### P3 — documentation and the `/ui` gallery are not foundations-level

The `/ui` gallery is a good idea and the README calls it a “living style guide”
([README.md:30](../README.md#L30)), but it auto-discovers only five component
demos (Button, Counter, Glyphs, Page primitives, Lazy frame). There is no color
role map, type specimen, spacing/radius scale, state matrix or dark-mode
foundations page, and no `DESIGN.md` for this app. The only token spec under
`docs/` is the bookstore example
([docs/superpowers/specs/2026-05-16-bookstore-theme-tokens-design.md](superpowers/specs/2026-05-16-bookstore-theme-tokens-design.md)),
which describes a different palette (`#3498db` primary, no dark mode) and can
mislead the next contributor.

Write a short `DESIGN.md` that records: the token groups and their allowed
uses; the brand decision (indigo marketing vs red/slate product); the
display-vs-mono type roles; the contrast rule and tested pairs; and the
allowlisted exceptions (print, showcase, marketing). Add foundation demos to
`/ui` (color roles, type scale, spacing, focus/disabled/error states, both
themes). A `design-tokens.json` snapshot of light/dark values would make the
system consumable outside the app; the current `/ui` gallery is a component
showcase, not a token catalogue.

### P3 — theme toggle state and other smaller consistency notes

- The toggle always renders `Glyph name="moon"`
  ([app/ui/theme-toggle.browser.tsx:86-103](../app/ui/theme-toggle.browser.tsx#L86-L103))
  with a generic “Design umschalten” label. In dark mode it still shows a moon,
  and there is no `aria-pressed`/current-state announcement. There is no sun
  glyph in the preset, so add one or expose state on the button.
- The primary nav mixes product labels with developer labels (`TermineUI`) and
  the admin nav exposes `Client-Test (Service)`; ADR-007 says showcase
  surfaces stay but should be visibly labeled. The mixed-language auth pages
  and “Termine sync” are the same class of content-system drift as the locale
  finding above.
- `theme.colors.brand.*` should not be the only unused semantic group; audit
  the theme contract for other low- or zero-consumer tokens (the `control`
  heights are used only six times, for example) before adding more.

## AI-slop check

The pattern is concentrated on the landing page; the product interior does not
read as generated.

Flagged:

- **Animated gradient-clipped hero text** plus a gradient divider and gradient
  app icon — the default AI-SaaS hero treatment. This is also the P0 bug; the
  fix is to remove it.
- **Indigo/violet default palette** (Tailwind indigo 50–900) unrelated to the
  theme's declared red brand and slate action palette.
- **Glass navigation:** `backdropFilter: blur(12px)` with a translucent surface
  at [app/ui/main-nav.tsx:281](../app/ui/main-nav.tsx#L281), for decoration
  rather than a functional need.
- **Floating pill badges over a mock dashboard** (traffic-light dots, progress
  bars, “KI-gestützt” and “Termine sync” chips), a generic three-feature-card
  grid with colored icon tiles, and a checkmark trust row.
- **Inter** as the landing face while the product's identity is JetBrains
  Mono — the generic choice sidesteps the app's most distinctive visual asset.

Not flagged:

- No stock photography, blurred glass cards everywhere, carousels or
  scroll-triggered animation in the product. The interior's monospace,
  slate/red, dense-grid identity is distinctive and coherent.
- The landing's copy is specific German product copy, not generic English
  filler, and its text-safe color variables pass AA.

Fix: deleting the animated gradient (also fixing P0), replacing the blur with
a solid header, removing or grounding the floating badges, and choosing one
accent that also appears in the product would do more for distinctiveness than
new decorative elements. Alternatively, commit to the landing as a separate
marketing brand with its own named tokens and a sentence in `DESIGN.md` saying
so.

## What is solid

- The typed contract, light/dark runtime, reset and CSS custom properties are a
  real foundation; 428 `fontSize`, 576 `space`, 254 `radius`, 155
  `border.default` and 66 `focus.ring` references show the system is used.
- The no-flash theme bootstrap, cookie + localStorage persistence, OS
  preference fallback and `color-scheme` handling are complete
  ([app/ui/document.tsx](../app/ui/document.tsx), [app/ui/theme-bootstrap.ts](../app/ui/theme-bootstrap.ts)).
- The theme toggle, view transitions, scoped frame transition, reduced-motion
  guard and their browser tests are thoughtful.
- The shared input mixin, admin-table, glyph set, tooltip/menu wrappers,
  confirm dialog, toast host, pending submit states and empty states give the
  interior a consistent interaction vocabulary.
- Responsive behavior is tested and visibly works: the nav becomes a drawer,
  admin tables become labelled cards, and 44px touch rules appear on hoverless
  devices.
- Focus-visible styles are present on most interactive elements, icon buttons
  carry aria-labels, and the app uses self-hosted fonts with no third-party
  tracker requests.
- The `/ui` gallery and the conformance script are the right foundations to
  build on; they need coverage, not replacement.

## Suggested order

1. **Fix P0 and the contrast system.** Remove or rework the hero gradient; retune
   muted/link/focus/danger tokens; replace danger-background-as-text with the
   danger-text tokens; fix danger button states; add a contrast test. Verify the
   hero line is painted in light, dark and mobile after hydration.
2. **Decide the brand and wire the shared Button to it.** Choose indigo or the
   red/slate identity; make it an actual token group; remove duplicate palettes;
   make primary actions one visual role.
3. **Make typography and title patterns systematic.** Add semantic type roles
   and explicit font-family roles; fix the page-title/breadcrumb duplication;
   set the auth language correctly.
4. **Tokenize breakpoints and motion; widen the conformance guard.** Bring the
   429/500 pages and state widgets into the theme; add foundation demos and a
   `DESIGN.md`.

## Verification evidence

- Rendered captures: `tmp/design-audit/home-light-desktop.png`,
  `home-dark-desktop.png`, `home-light-mobile.png`, `login-light-desktop.png`,
  `admin-users-light.png`, `admin-users-dark.png`, `admin-users-light-mobile.png`,
  `settings-light.png`, `lists-dark.png`, `gallery-light-desktop.png`.
- Contrast values were computed from the literal token values in
  [app/theme.tsx](../app/theme.tsx) (WCAG 2.x relative luminance); the
  hero's post-hydration computed style and constructed-stylesheet rule were
  inspected directly in Chromium. No application code was changed during the
  audit itself; the follow-up fix pass is recorded below. The screenshots and
  helper scripts under `tmp/design-audit/` are local evidence only.

## Fix pass — 2026-12-17

**Hero (P0, resolved).** The gradient-clipped span was replaced with a solid
`accentText.indigo` heading accent in
[app/ui/scaffold-home-page.tsx](../app/ui/scaffold-home-page.tsx); the
`gradientShift` keyframes used only by that span were removed from
[app/ui/home-styles.tsx](../app/ui/home-styles.tsx). After client boot the
span now computes `color: rgb(79, 70, 229)` and
`-webkit-text-fill-color: rgb(79, 70, 229)` with no background image, and the
second line is visible. The fixed capture is
`tmp/design-audit/hero-title-fixed.png`.

**Text contrast (P1, resolved for the core tokens).** The light and dark values
in [app/theme.tsx](../app/theme.tsx) are now:

| Token                                   | Before (light / dark)      | After (light / dark)  |
| --------------------------------------- | -------------------------- | --------------------- |
| `colors.text.secondary`                 | `#5a5e62` / `#a0a4a8`      | `#4b5054` / `#b8bcc0` |
| `colors.text.muted`                     | `#94989c` / `#6c7074`      | `#5b6064` / `#a6aab0` |
| `colors.text.link`                      | `#2dacf9` / `#5bc0ff`      | `#0369a1` / `#5bc0ff` |
| `colors.focus.ring`                     | `#2dacf9` / `#5bc0ff`      | `#0369a1` / `#5bc0ff` |
| `action.primary.foreground`             | rgba white 92%             | `#ffffff`             |
| `action.danger.foreground`              | rgba white 92% / `#1e2226` | `#ffffff` / `#ffffff` |
| `action.danger.background` (dark)       | `#ef4444`                  | `#dc2626`             |
| `action.danger.backgroundHover` (dark)  | `#dc2626`                  | `#b91c1c`             |
| `action.danger.backgroundActive` (dark) | `#b91c1c`                  | `#991b1b`             |

The light secondary was darkened so the raised muted value retains a visible
hierarchy. [app/ui/theme/contrast.test.ts](../app/ui/theme/contrast.test.ts)
now asserts every text token on every surface level (4.5:1), the focus ring
(3:1), the danger/success surface text, and every action foreground on all
three interaction backgrounds.

**Danger cleanup (P1, resolved for text/buttons).** All red text that used
`colors.action.danger.background` was moved to `theme.surface.dangerText`; the
solid danger button now reads the theme's danger action tokens; the outline
danger button uses `surface.dangerText` plus `action.danger.border`; input and
error borders use the danger border token. Two latent white-on-light bugs
(`users-export-page` field errors and the uploads validation error) and the
two places using `action.danger.border` as text were corrected in the same
pass. The password checklist now uses the success foreground and muted text
tokens, and the standalone 429/500 fallback pages use `light-dark()` with the
retuned palette values.

**Verification at the end of the pass:** `npm run typecheck`, `npm run lint`
(including the theme-conformance script), `npm run format`, the new contrast
test, the password-checklist browser test (Chromium + Firefox) and the hero
render check passed. Full suites: server 241 files / 416 suites / 2,648 tests
(2,646 pass, 1 skipped, 1 todo, 0 fail); browser 92 files / 146 suites / 1,412
tests (1,412 pass, 0 fail); e2e 69 files / 73 suites / 364 tests (364 pass,
0 fail).

**Still open at the end of this pass:** brand/action consolidation, strict
control-border contrast, typography/locale/page-title drift, breakpoint/motion
tokens, the literal-colour conformance guard and the theme-toggle state
affordance. [DESIGN.md](../DESIGN.md) records these as explicit contributor
guidance.

## Brand/action fix pass — 2026-12-17 (follow-up)

**Decision: indigo is the single brand and primary-action accent; red stays
semantic danger only.** This removes the three-way palette split without making
primary actions look destructive, and gives the product one identifiable
primary role.

- **Contract and values.** [app/ui/theme/contract.ts](../app/ui/theme/contract.ts)
  now declares `colors.brand` (`accent`, `accentHover`, `background`,
  `backgroundHover`, `backgroundActive`, `foreground`, `border`, `subtle`).
  [app/theme.tsx](../app/theme.tsx) replaces the legacy red brand values with one
  shared light/dark indigo palette; `colors.action.primary` mirrors the brand
  solid states so the two groups cannot drift. The dark solid uses light indigo
  with a dark foreground (`#818cf8` / `#151515`) so the fill stays distinct on
  dark surfaces while every state passes AA.
- **Consumers.** [app/ui/main-nav.tsx](../app/ui/main-nav.tsx) drops its local
  `indigo` constant; the logo gradient/text and nav CTAs read `brand.*` and
  `action.primary.*`. [app/ui/home-colors.ts](../app/ui/home-colors.ts),
  [app/ui/home-styles.tsx](../app/ui/home-styles.tsx) and
  [app/ui/scaffold-home-page.tsx](../app/ui/scaffold-home-page.tsx) drop the
  duplicate `indigo` palette and `--home-accent-indigo*` variables; the landing
  hero, labels and tinted tiles use the theme brand/action tokens, while amber,
  emerald and rose remain marketing-only decorative accents. Accent text that
  previously borrowed `action.primary.background` as ink now uses the
  text-safe `brand.accent`; the selected radio-card tint (`${var}15`, invalid
  CSS) now uses `brand.subtle`.
- **Shared Button.** [app/ui/theme/button.ts](../app/ui/theme/button.ts) is now
  app-owned CSS with no upstream palette underneath (the separate
  `upstream-button.ts` wrapper was removed). `primary` reads `action.primary`,
  `neutral`/`secondary` read `action.secondary`, `ghost` reads text/surface
  tokens, `danger` reads `action.danger`, and `dangerOutline` reads
  `surface.dangerText` + `action.danger.border`; focus uses `focus.ring`. The
  native `type="button"` default and anchor `buttonLink()` host behavior are
  preserved.
- **Guards.** `app/ui/theme/contrast.test.ts` now asserts brand accent contrast
  on every surface, brand foreground contrast on every solid state, brand
  border non-text contrast, and exact `brand`/`action.primary` equality.
  `app/ui/theme/button.test.browser.tsx` asserts every Button tone's computed
  colours resolve from the theme tokens in light and dark mode, including
  `buttonLink()`.

**Verification:** typecheck, lint and format clean. Full suites: server 241 files
/ 416 suites / 2,650 tests (2,648 pass, 1 skipped, 1 todo, 0 fail); browser 92
files / 147 suites / 1,414 tests (1,414 pass, 0 fail); e2e 69 files / 73 suites /
364 tests (364 pass, 0 fail).

**Remaining open at the end of this pass:** strict control-border contrast,
typography/locale/page-title drift, breakpoint/motion tokens, the
literal-colour conformance guard and the theme-toggle state affordance.

## Control-border fix pass — 2026-12-17 (follow-up)

**Decision: add a dedicated semantic `colors.border.control` token instead of
darkening the decorative border ramp.** `border.subtle`/`border.default` remain
intentionally light for cards, panels, tables and dividers, while control
boundaries that are required to identify an input or other interactive edge
now reach WCAG 1.4.11 non-text contrast (≥ 3:1).

- **Token values.** [app/ui/theme/contract.ts](../app/ui/theme/contract.ts) adds
  `colors.border.control` (`--rmx-color-border-control`), and
  [app/theme.tsx](../app/theme.tsx) supplies `#73787c` light / `#898e92` dark.
  The light value measures 3.43–4.29:1 and the dark value 3.47–4.84:1 against
  all five neutral surfaces (`lvl0`–`lvl4`), so controls remain compliant on
  page, panel and raised fills. The shared token is also independent of the
  brand/action indigo palette.
- **Migrated boundaries.** [app/ui/mixins/input.ts](../app/ui/mixins/input.ts)
  now draws the shared input/select/textarea border with
  `colors.border.control`; [app/ui/mixins/admin-table.ts](../app/ui/mixins/admin-table.ts)
  migrates the filter input, filter/select controls, select mixin, joined row
  action group, icon segments and floating kebab trigger. Custom form controls
  and critical edges were brought onto the same token: the lists editor and
  toolbar controls (including icon-only toolbar, menu, picker, close and
  action-group buttons), appointment sidebar selects and nav arrows, page-size
  select/custom-size input, sidebar filter input and selects, users export
  inputs, dashboard search, offer-config time selects, webhook composer inputs,
  upload drop zone, agent-chat textareas/free-text inputs, and the appointment
  time-choice chips and resource cards. Text-labelled segmented button groups
  and the shared Button keep their action-token borders.
- **Buttons decision.** Text-labelled buttons keep their `action.*` fills and
  borders (and ghost buttons stay borderless): their visible label is the
  identifying affordance and already meets AA text contrast, so applying the
  neutral control border globally would flatten the action hierarchy without a
  1.4.11 benefit. Icon-only controls and joined icon action groups do use
  `colors.border.control` because no text label supplies the boundary. The
  shared Button and the indigo brand/action tokens are unchanged.
- **Checkboxes decision.** Native checkboxes and radios keep user-agent
  appearance, which is covered by the WCAG 1.4.11 user-agent exception and
  follows `color-scheme` in both themes. Where checked accents are authored
  they use `focus.ring`, `success.foreground`, `action.primary.background` or
  `action.danger.border`; the account-deletion confirmation checkbox moved from
  the too-dark-on-dark `action.danger.background` to `action.danger.border` so
  every checked fill clears 3:1 against the neutral surfaces. No
  `appearance: none` rewrite was added just to recolour unchecked borders.
- **Guards.** [app/ui/theme/contrast.test.ts](../app/ui/theme/contrast.test.ts)
  now asserts `colors.border.control` at ≥ 3:1 on every neutral surface and
  secondary-action fill state in both themes, plus the `action.danger.border`
  error/outline edge that input errors use and the checkbox accent fills.

**Verification:** typecheck, lint, format and knip clean; the contrast test
passes in light and dark. Full suites recorded after the pass: server 241 files
/ 416 suites / 2,654 tests (2,652 pass, 1 skipped, 1 todo, 0 fail); browser 92
files / 147 suites / 1,414 tests (1,414 pass, 0 fail); e2e 69 files / 73 suites /
364 tests (364 pass, 0 fail).

**Remaining open:** typography/locale/page-title drift, breakpoint/motion
tokens, the literal-colour conformance guard and the theme-toggle state
affordance.

## Follow-up — 2026-12-18 (remaining open items resolved)

**Typography, locale, page titles.**

- Migrated the remaining app UI typography declarations to the theme tokens: 105 raw `fontSize` declarations (plus 20 PDFKit point sizes left as the documented print exception), 41 raw `lineHeight` (+1 demo), 24 `letterSpacing` and 52 `fontWeight` declarations. Added `fontFamily.display` for the landing Inter stack, `fontSize.displaySm`/`displayMd` (36/48px marketing display sizes) and `lineHeight.none` (1) to [app/theme.tsx](../app/theme.tsx) and [app/ui/theme/contract.ts](../app/ui/theme/contract.ts). `app/ui/scaffold-home-page.tsx` now reads `theme.fontFamily.display` and the display sizes instead of literals.
- Localized the auth flow, its document titles, accessible labels and breadcrumb labels to German: [app/actions/auth/pages.tsx](../app/actions/auth/pages.tsx), [app/actions/auth/controller.tsx](../app/actions/auth/controller.tsx), [app/ui/navigation.ts](../app/ui/navigation.ts) and the 403 page/fallback link in [app/ui/forbidden-page.tsx](../app/ui/forbidden-page.tsx). Auth tests and document-title/register-link e2e assertions were updated to the German copy.
- Removed `PageSection`'s `titleHidden` mode and its hidden-title CSS; every `PageSection` now renders a visible `h1`, including settings and all four Verwaltung grids in list and editor states. `app/actions/settings/controller.test.ts` now asserts the single visible page `h1`.

**Breakpoints and motion.**

- Added [app/ui/theme/breakpoints.ts](../app/ui/theme/breakpoints.ts) with literal `media.lower`/`media.higher` query keys on the preferred 480/640/768/900/1024/1200 scale, plus `media.hoverHigher`/`hoverNoneOrLower` composites. Migrated the hot 480/640/768/769/900/901/1024 media queries (including the combined hover/narrow rules and the lists/admin floating-action breakpoints) to token keys.
- Added [app/ui/theme/motion.ts](../app/ui/theme/motion.ts) with `duration` tokens (`fast` 120ms, `base` 150ms, `emphasis` 180ms, `slow` 200ms) and `standard`/`out`/`in` easings. Migrated 120/150/180/200ms transition and animation declarations across 21 source files (plus the shell `animation-duration`), preserving computed durations; long landing pulse/float, SSE pulse and thinking-dot keyframe durations remain local decorative exceptions.

**Colour-literal guard and context menus.**

- Rewrote [scripts/check-theme-conformance.ts](../scripts/check-theme-conformance.ts) to reject unallowlisted `#hex`/`rgb()`/`rgba()`/`hsl()`/`hsla()` literals in `.ts`, `.tsx` and `.css` files (comments stripped so issue references are not matched), with an explicit reasoned allowlist for the theme value file, marketing palette, `/ui` gallery demo CSS, scroll-restoration showcase fixtures, standalone 429/500 HTML, print/PDF utilities and tests/demos.
- Replaced the hardcoded 55-literal palette in [app/ui/theme/menu/style-values.ts](../app/ui/theme/menu/style-values.ts) with `theme.*` references so context menus use the app brand, action, surface and focus tokens.
- Migrated product literal colours to tokens: appointment foreign/ghost/drag/non-offering states (brand, surface and danger tokens + `color-mix`), connection indicator dots (success/warning/danger tokens), confirm/delete, command-palette and lists scrims (`theme.colors.overlay.scrim`), uploads bulk-action divider (`action.primary.foreground` via `color-mix`) and error-card shadow (`theme.shadow.lg`).

**Theme toggle state.**

- Added a `sun` glyph to the glyph contract/preset. The toggle now exposes `aria-label="Dunkelmodus"` + `aria-pressed`, switches its `sun`/`moon` glyph with the effective theme, uses the tooltip “Dunkelmodus umschalten”, follows OS preference changes when no explicit choice is stored, and treats OS-dark as dark before the first click. Browser tests cover pressed state/glyph switching; the header-tooltip e2e and docs were updated.

**Verification (2026-12-18).** `npm run typecheck`, `npm run lint` (including the extended conformance check), `npm run format` and `npm run knip` all clean. Full suites: server 241 files / 416 suites / 2,654 tests (2,652 pass, 1 skipped, 1 todo, 0 fail, ~229 s); browser 92 files / 147 suites / 1,416 tests (1,416 pass, 0 fail, ~104 s); e2e 69 files / 73 suites / 182 tests per project (Chromium + Firefox: 364 pass, 0 fail, ~560 s per project parallel).

## Follow-up — 2026-12-19 (hydration-aware visual audit)

A fresh rendered pass at 1440×900, 768×1024, and touch 390×844 in light and
dark mode found defects that only appeared **after hydration**. Chromium's
CSSOM serialization drops declarations when a `var()`-valued shorthand and a
later overlapping longhand share one `css()` descriptor, so the server HTML
looked correct while the adopted client stylesheet lost sides.

- **Hydrated rule loss (P1, resolved).** Spell out physical longhands instead
  of a var-valued shorthand plus an override. Fixed the shared page scroller
  gutters ([app/ui/layout.tsx](../app/ui/layout.tsx)), the lists card body and
  joined row-action borders
  ([app/actions/lists/public/lists-styles.ts](../app/actions/lists/public/lists-styles.ts)),
  the admin edit button
  ([app/ui/mixins/admin-table.ts](../app/ui/mixins/admin-table.ts)), the
  settings danger zone ([app/actions/settings/controller.tsx](../app/actions/settings/controller.tsx)),
  the agent-events confirmation gate
  ([app/ui/agent-events-page.tsx](../app/ui/agent-events-page.tsx)), and the
  customer chat bubble corners
  ([app/ui/agent-chat/shell.tsx](../app/ui/agent-chat/shell.tsx)).
- **Product gutters and chrome alignment (P1/P2, resolved).** The 16px page
  gutters now survive hydration on every viewport. The shared `MainNav` and
  `AppFooter` gained surface-aware inner containers so product pages align to
  Layout's 1200px grid and 16px gutter, while marketing/legal pages keep the
  1100px/32px grid
  ([app/ui/main-nav.tsx](../app/ui/main-nav.tsx),
  [app/ui/footer-styles.ts](../app/ui/footer-styles.ts),
  [app/ui/layout.tsx](../app/ui/layout.tsx)).
- **Dense-grid legibility (P2, resolved).** Six-digit IDs were truncated to
  `10…` in the admin lists/clients grids and German timestamps were clipped in
  the chat log. Widened the ID columns from 48/60px to 80px
  ([app/ui/admin-lists-page.tsx](../app/ui/admin-lists-page.tsx),
  [app/actions/client/grid-page.tsx](../app/actions/client/grid-page.tsx),
  [app/actions/client/service-page.tsx](../app/actions/client/service-page.tsx))
  and the two timestamp columns from 145px to 160px
  ([app/ui/admin-chatlog-page.tsx](../app/ui/admin-chatlog-page.tsx)).
- **Regression guards.** [app/ui/app-footer.test.e2e.ts](../app/ui/app-footer.test.e2e.ts)
  now asserts public/product grid alignment and post-hydration page gutters;
  [app/actions/lists/lists-compact-layout.test.e2e.ts](../app/actions/lists/lists-compact-layout.test.e2e.ts)
  asserts the card-body gutters and joined action-button borders.

**Verification (2026-12-19).** `npm run typecheck`, `npm run lint` and
`npm run format` clean. Full server suite: 245 files / 421 suites / 2,677 tests
(2,675 pass, 1 skipped, 1 todo, 0 fail); full browser suite: 93 files / 149
suites / 1,428 tests (1,428 pass, 0 fail); full parallel e2e suite: 71 files /
75 suites / 189 tests per project (Chromium + Firefox: 378 pass, 0 fail).

## Follow-up — 2026-12-20 (fresh capture and dense-grid pass)

The capture scripts in `tmp/design-audit/` were re-run against the running app at
1440×900 and 390×844 in light and dark mode, with new captures for
`/admin/clients-service` (list, dark, mobile, edit/create) and its local
`/admin/clients` counterpart. `npm run lint` (including the theme-conformance
guard) and `npm run format` report clean; the earlier token, contrast,
typography, breakpoint/motion, locale and theme-toggle work still holds in the
captures.

### Resolved in this pass

- **Service-page space waste.** `/admin/clients-service` still rendered a
  117px-tall technical notice ("Liste, Sortierung, Filter, Pagination und
  Schreibvorgänge laufen über HTTP; die App benutzt für diese Route nicht die
  lokale Client-Tabelle.") between the page title and the grid. That duplicated
  the page's own "Client-Test (Service)" identity and consumed prime vertical
  space. The notice and its badge are removed; the refresh control now sits in
  the filter bar before "Neu anlegen", matching the local Client-Test page
  ([app/actions/client/service-page.tsx](../app/actions/client/service-page.tsx)).
  The earlier subtitle was removed in the same spirit. The filter placeholder
  is shortened to the users-grid wording ("Name, E-Mail oder ID...") so it no
  longer truncates beside the extra toolbar action.
- **Appointments delete header clipped at desktop.** The `/appointments/new`
  table gave the delete column 45px, enough for the row icon but not for the
  `table.th` nowrap "LÖSCHEN" header (uppercase + 8px side padding). At
  1440×900 the header text spilled 21px past the table and made the scroll
  wrapper horizontally scrollable. The column is now 80px and the wrapper
  measures `scrollWidth === clientWidth` (998px). Guarded by
  [app/actions/appointments-new/appointments-new-table-fit.test.e2e.ts](../app/actions/appointments-new/appointments-new-table-fit.test.e2e.ts).
- **Mobile card values overflowed their cards.** On the 390px client-service
  capture a long unbroken email cell measured 330px inside a 308px card. The
  shared stacked-card rule now sets `overflowWrap: 'anywhere'` on `tbody td`
  ([app/ui/mixins/admin-table.ts](../app/ui/mixins/admin-table.ts)), so long
  emails, IDs and names wrap instead of crossing the card edge.
  `assertMobileCards` in [test/responsive.ts](../test/responsive.ts) now guards
  every grid's cards against cell overflow.
- **Status casing and locale.** The seeded lowercase `active` row was styled
  and toggled as inactive in both client grids because the comparisons were
  case-sensitive; it also showed English status text in a German admin UI.
  Legacy/imported rows are now normalised once in
  [app/actions/client/client-status.ts](../app/actions/client/client-status.ts)
  and both client grids, their toggle controllers and the row context menu use
  it. Badges read "Aktiv"/"Inaktiv" (unknown service values pass through), and
  the lowercase row now renders and toggles as active. Guarded by
  [app/actions/client/client-status.test.ts](../app/actions/client/client-status.test.ts)
  and the updated grid-page test.

### Current scorecard

Visual read from the 2026-12-20 captures; this is not a new screen-reader or
full WCAG conformance audit.

| Dimension             | Score | Evidence                                                                                                      |
| --------------------- | ----- | ------------------------------------------------------------------------------------------------------------- |
| Color consistency     | 9/10  | Single indigo brand/action source, conformance guard passes; status pills still have two visual families.     |
| Typography hierarchy  | 9/10  | Tokenized scale with explicit display/body/mono roles; all captured pages follow it.                          |
| Spacing rhythm        | 8/10  | Theme spacing used throughout; a few local decorative exceptions remain.                                      |
| Component consistency | 9/10  | Shared Button/Input/Table; service page now matches the Client-Test toolbar; one status-pill pattern remains. |
| Responsive behavior   | 9/10  | Mobile cards wrap values; appointments header fits at 1440; responsive matrix passes.                         |
| Dark mode             | 9/10  | Complete light/dark token pairs, no-flash bootstrap, verified toggle state.                                   |
| Animation             | 8/10  | Motion tokens and reduced-motion guard; long decorative keyframes stay local by design.                       |
| Accessibility         | 8/10  | Contrast/focus token tests pass and labels are present; no new assistive-technology pass here.                |
| Information density   | 9/10  | Service-page notice removed (grid gains 117px); dense tables keep clear hierarchy.                            |
| Polish                | 8/10  | Empty/loading/error states present; status-pill families and mixed developer labels remain P3.                |

**Open residuals (P3).** Client/appointment status pills use solid
indigo/red fills while the users grid uses an outlined green/neutral pill; a
shared semantic status component would converge them. Navigation still exposes
showcase labels (`TermineUI`, `Client-Test (Service)`) per ADR-007. No new
AI-slop patterns were added; the landing's expressive composition remains the
documented second surface in [DESIGN.md](../DESIGN.md).

**Verification (2026-12-20).** `npm run typecheck`, `npm run lint` and
`npm run format` clean. Client server tests: 4 files / 88 tests pass (including
the new status-normalisation test). Client context-menu browser test: 6 pass
(Chromium). E2E (Chromium): the new appointments table-fit test passes, and
`admin-grids-responsive` plus the mobile route matrix pass (35 tests). Captures
and helper scripts are refreshed under `tmp/design-audit/` (gitignored).

## Follow-up — 2026-12-20 (focused-panel and appointment-grid audit)

A fresh rendered read of the 1440×900 and 390×844 captures — including real
create/edit URLs for `/admin/clients` and `/admin/clients-service` — found
several issues the earlier capture list missed. `?create=1` and `/edit/1` were
not valid state URLs for these pages, so the previous "create/edit" images were
actually duplicates of the list view.

### Resolved in this pass

- **Client focused panels clipped the grid (P1).** With the edit/create panel
  open, both client grids kept all seven columns at the 840px floor inside a
  ~553px column. `Status`, `Registriert` and the row actions were pushed behind
  a horizontal scrollbar. Both [grid-page.tsx](../app/actions/client/grid-page.tsx)
  and [service-page.tsx](../app/actions/client/service-page.tsx) now pass
  `hasPanel` to `GridTable`, drop the repeated ID and registration columns while
  the panel is open, move the trailing fade to `Status`, and apply the same
  480px focused-table floor used by `/admin/users`. At 1440px the wrap measures
  `scrollWidth === clientWidth` and the action header stays inside the grid.
- **Stacked panels appeared below a full grid (P1).** Only users, lists and
  offering-configs ordered the panel first. The shared `table.stickyPanel` now
  applies `order: -1` at `<=1200px`, so the opened editor is the first thing in
  view on tablets and phones for clients, Verwaltung appointments/resources/
  offerings, webhooks and appointments-new.
- **Appointment grid headers and body disagreed (P1).** When fewer than seven
  days had offerings, the header rendered `repeat(visibleDays, 1fr)` while
  `gridBodyStyle`'s static `repeat(7, 1fr)` won during CSS adoption. The body
  columns were narrower than their headers and the remaining tracks were blank.
  Removed the fixed column count from the base styles so the dynamic week track
  list owns both rows; a new e2e assertion compares the two computed track lists.
- **Mobile card wrappers drew a second border (P2).** `table.wrap`'s frame
  remained around the stacked card rows. The shared `mobileCards` rules and the
  lists card copy now drop the wrapper border/background/radius at their card
  breakpoints, and `assertMobileCards` guards the frameless wrapper.
- **Mixed English copy (P2).** The client status selects showed `Active`/
  `Inactive` while badges showed `Aktiv`/`Inaktiv`; the appointment week range
  used English month abbreviations (`Dec 14 – Dec 20, 2026`) and the empty
  state read "No bookable slots this week."; the dashboard activity seed and
  unknown-user fallbacks were English as well. All are now German, and the
  primary nav/breadcrumbs use `Startseite` (plus labels for `/notifications`
  and `/chat`) instead of `Home`/unlabelled fallbacks.
- **Updated-at timestamps clipped (P2).** `/verwaltung/appointments` lost the
  last characters of `20.12.2026, 11:53` in an evenly divided column. The date
  column is now 120px and the updated-at column 180px so both the default email
  address and the full timestamp fit at 1440px.

### Verification (2026-12-20 follow-up)

`npm run typecheck`, `npm run lint` (including theme conformance) and
`npm run format` are clean. Targeted server tests: 7 files / 132 tests pass.
Browser tests: 3 files / 124 tests pass (Chromium + Firefox). Chromium e2e:
appointment sidebar + client panel layout 5 pass; `admin-grids-responsive` 11
pass; `mobile-route-matrix` 24 pass; grid/floating-action/scroll/prefetch
suites 18 pass. Captures in `tmp/design-audit/` were refreshed with valid
service edit/create URLs.
