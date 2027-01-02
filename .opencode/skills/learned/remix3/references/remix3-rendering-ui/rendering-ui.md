# Remix 3 Rendering: UI Blocks, Document Shell, and Raw HTML

**Consolidated:** 2026-12-17 from `first-party-ui-blocks.md`, `rendering-ui-and-html.md`; 2026-12-23 absorbed `remix3-jsx-attribute-conventions/jsx-attributes.md`.

**Source:** installed guide `node_modules/remix/guides/04-rendering-ui.md` — §"Optional headless UI primitives", with the styling sections §"Styling with css and dynamic style values" and §"Cascade layers and app-owned design tokens".

**Extracted:** 2026-09-26
**Revalidated:** 2026-12-17 against preview release `v0.0.20261216-main-a088fee0` / source `a088fee0` (`remix` 3.5.0, `@remix-run/ui` 0.16.0, `@remix-run/component` 1.5.0); the `@remix-run/ui/autocomplete` primitive added at #12524 is released in 0.16.0 and now powers the appointment-title, grid-filter, and lists-sidebar autocomplete pilots. Earlier history: 2026-12-14 added the `@remix-run/ui/autocomplete` primitive and appointment-title pilot (source `7b157437`; then `@remix-run/ui` 0.15.0); 2026-12-08 added the responsive menu-item `hidden` contract and asynchronous-selection test note, and the `@remix-run/ui/tooltip` primitive and its opt-in `passThroughClicks` dismissable-layer option (source `5052d59d`); 2026-12-04 added the `@remix-run/ui/button` behavior mixin and updated the primitive list to `0.15.0` (source `122d2187`); 2026-12-01 recorded the #12262 immediate select/combobox/listbox selection behavior and removed flash APIs (source `9345dc17`); 2026-11-30 recorded the #12260 dialog reload durability and the #12470/#12260 menu focus nuance (source `0bf53f10`); 2026-11-27 added the `@remix-run/ui/dialog` primitive and recorded the menu/popover migration to `menu.PopoverContext`, `menu.Portal`, and `data-state` styling (landed at source `ab07c1d8`, #12170; behavior re-checked at source `56522c2e`); the toast/breadcrumb deltas are unchanged. Toasts moved to a shell-owned `ToastHost` that renders into the overlay root (2026-11-24; the imperative `showToast` API, vendor comparison, and CSP/style-prop deltas are unchanged; the stack is now click-through, capped at the newest three, and width-bounded). Primitive list and styling deltas last checked 2026-12-17 against source `a088fee0` (`@remix-run/ui` 0.16.0).

**Context:** Choosing a `remix/component/*` building block, or deciding whether to use, wrap, or replace a vendor component.

## Problem

The primitives/ownership model is guide-only: no dedicated skill covers this app's button styling or unsupported primitives such as `@remix-run/ui/accordion` and `@remix-run/ui/select`, so a generic "use the vendor component" answer misses this app's deliberate wrappers and replacement.

## Solution

Use the guide's selection model, then this app's concrete decisions.

**Selection order (installed `@remix-run/ui` 0.16.0):**

1. **Native elements styled with `css()`** — keep the real `<button>`/`<input>`/checkbox/radio and style it with `remix/component` style descriptors (guide §"Styling with css and dynamic style values"). The former `@remix-run/ui` styled `button`/`input`/`checkbox`/`radio` mixins and the `breadcrumbs` module were deleted in the 0.11 → 0.12 cleanup (#11986), so there is no vendor style mixin to import; the app owns its button styling in `app/ui/theme/button.ts` using the theme action tokens. The `button()` mixin added in 0.15.0 is behavior-only (disabled/focusable semantics, non-button keyboard activation), not a replacement for that styling; adoption seam, CSS/selector fallout, and tests are in §"Focusable-disabled buttons and button-like rows" below.
2. **Headless primitives** — `@remix-run/ui` 0.16.0 ships `accordion`, `anchor`, `autocomplete`, `combobox`, `dialog`, `form`, `listbox`, `menu`, `popover`, `select`, `tabs`, `toast`, `toggle`, and `tooltip` (ui README "Primitives"; `animation` is the separate motion module). `toast` arrived with #12084, `dialog` with #12170, `tooltip` with #12278 (`Context` + `trigger()` + `popup({ placement, offset })` + `arrow()` mixins render a portaled popup, and a transient tooltip layer can opt into `passThroughClicks` so outside clicks reach the layer below it), `autocomplete` with #12524 and released in 0.16.0 (`Context` + `input()`/`popover()`/`list()`/`option()`/`clear()`/`Portal` mixins for a free-text input with optional popup suggestions and consumer-owned filtering, sync or async via `onQueryChange(query, signal)`), the 0.13→0.14 bump changed no primitive exports, and 0.14→0.15 adds the behavior-only `button` mixin (`@remix-run/ui/button`) with no changes to the existing primitives; 0.16.0 is the 3.5.0 release fold of that set. They own structural attributes, keyboard/focus behavior, and disclosure/selection state. Use `default*` for uncontrolled and the controlled prop/callback when the parent owns state (names differ by component). Use them only when the product needs their behavior or different markup, not just different colors; the app then owns labels, ARIA, and pointer/keyboard behavior. Select/combobox still need a hidden input to participate in a form; `autocomplete` submits its own input value because free text is valid. There are no `/primitives` subpaths in this build.

**Icon tooltips in the shell use the vendor primitive.** `app/ui/theme/tooltip.tsx` wraps `tooltip.Context`/`popup`/`arrow` with app theme tokens; `tooltip.trigger()` stays on the control, which keeps its `aria-label` because the popup is visual-only. Adopted by the theme toggle, notification bell, and the settings/logout session actions (`app/ui/layout/nav-session-actions.browser.tsx`, a client entry so the trigger hydrates). The chatlog pane's close link is also a client entry (`app/ui/admin-fragments/chatlog-close-link.browser.tsx`). The lists editor's per-item action cluster (inside the `ListsClient` entry) wraps its icon actions in `tooltip.GroupContext` and keeps the hover-revealed cluster pinned via `onTooltipOpenChange` while a tooltip is open; the offerings grid's per-row kebab is separately hydrated (`admin-offerings-row-menu.tsx`) and uses the same wrapper. The shared surface mounts its portal lazily on the first open (dense rows do not pay for hidden popups), fades in/out with `@starting-style`, and skips the transition under `[data-instant]` and `prefers-reduced-motion`. Content-level row actions that are server-rendered per item (the chatlog list's menu/detail/delete actions, appointment row actions, and the admin users/clients grids) keep native `title` rather than paying a client-entry boundary per row; `tooltip.trigger()` gets `data-state` but no behavior outside a client entry.

Interactive controls must sit inside a `clientEntry(...)` boundary, directly or via an interactive ancestor (see `remix3-client-entries`).

**Styling deltas:**

- **JSX `style` props are blocked by the app CSP.** The guide recommends the `style` prop for values that change continuously (progress, coordinates, transforms), but `contentSecurityPolicy()` sets `style-src-attr 'none'` and the component runtime writes a **string** `style` prop with `setAttribute('style', …)` (`@remix-run/component/src/runtime/vdom.ts:3714` at source `9ab112e2`; style *objects* go through CSSOM `patchStyleObject` at `:3880`, which CSP does not block), so a string `style` prop never reaches the page. Use `css()` for bounded value sets (generated classes are content-addressed and cached by serialized style, so a repeated value reuses its class) and CSSOM (`el.style.x = …` in a ref/handler) for continuously changing geometry. Examples: `app/ui/scaffold-home-page.tsx` (bounded progress widths/tones), `app/actions/admin/uploads/controller.tsx` (quota bar), `app/ui/appointment-grid.browser.tsx` (drag transforms). Policy detail: `remix3 § Server > Security`→ `security-gotchas/security-middleware.md`.
- **Keep hot per-row `css()` objects flat.** Since #12595 (`5a18b09a`), `processStyleClass` has a dedicated flat-object key path (`serializeFlatStyleKey`): plain style objects with primitive values skip `JSON.stringify`, while nested selectors/at-rules, arrays, functions, class instances, and strings needing JSON escaping fall back to the `JSON.stringify` cache. Keep static nested rule trees in module-scoped descriptors and put only changing primitive values in a flat per-row/per-cell descriptor. The `/lists` item row does this: `listItemRowStyle` owns the hover/focus/media/grabbed selectors, `listItemRowToneStyle` selects one of four flat border/background descriptors, and `priorityBadge`/`listItemDoneStyle`/`rowActionsForcedStyle` are module-scoped instead of minted per row. `app/ui/mixins/segmented.ts` keeps its `@media` min-height in `segmentedButtonBaseStyle` and returns `[base, css(flat per-segment props)]`. Do not fold nested selectors, arrays, functions, or object values into dynamic per-item descriptors.
- **Share per-row event descriptors instead of minting them in the row loop.** Since #12596 (`39339fae`), `@remix-run/component` fast-paths direct `on()`/`css()` mixin descriptors during host prop normalization and shares `matchesKeyed` for keyed prefix/suffix diffing. Keep static tooltip/button descriptors module-scoped and delegate repeated row interactions from one element-list container listener (the `/lists` `onListClick`/`onListChange`/`onListKeyDown` path); `lists-render-complexity.test.browser.tsx` asserts the unique direct event descriptor count does not scale with row count.
- **Single-site named styles are a pre-#12193 convention.** The guide's placement rule (keep a descriptor used at one JSX site inline; name it when multiple sites share it or a variant map clarifies; extract at the second use) postdates most of this app: 472 of 1,068 `css()` descriptors were named constants used at exactly one site at the 2026-11-14 audit, and the population has grown to ~1,390 raw `css({` sites since. Follow the guide for new code; do not churn the existing set without a dedicated sweep. The variant half of the rule is live: `app/actions/lists/public/lists-view.tsx` puts the grabbed-row highlight behind `&[data-grabbed]` in the row style instead of a second `css()` call.

**App-specific deltas:**

- **Button is app-owned, not used raw.** `app/ui/theme/button.ts` owns all button styling: every tone reads the theme's `action.*` tokens (no upstream palette underneath), `buttonDefaultAttrs` adds the native `type="button"` default, and the mixin tuple is rebound to `HTMLButtonElement` (a type-level workaround for TypeScript's order-sensitive recursive assignability). `buttonLink()` rebinds to `HTMLAnchorElement` so a navigation link is styled as a button without nesting a `<button>` inside an `<a>`.
- **The shared button must keep the native `type="button"` default.** `buttonDefaultAttrs` defaults a native `<button>` host with no explicit `type` to `type="button"`; without it, every untyped `<button mix={[button()]}>` — including click-only actions — renders as an implicit `type="submit"`. `tsc` and render-tree tests cannot see this; assert the rendered `type` in a browser test (`app/ui/theme/button.test.browser.tsx`). Keep the `createMixin` that returns `createElement(handle.element, { ...props, type: 'button' })` when `hostType === 'button'` and `props.type === undefined`.
- **Never nest a `<button>` in an `<a>` — it only *looks* fine outside a form.** In Chromium and Firefox alike, `<a><button>` navigates when there is no form owner, but inside a `<form>` the inner button's default submit wins and the link silently submits the form. That is how the `/verwaltung/appointments` Zeitraum/Status chips broke (they reloaded `?filter=`, dropping `period`/`status`) once the vendoring removed the implicit `type="button"`. Style the `<a>` with `buttonLink()` and enforce the content model with the repo-local oxlint rule `remix-a11y/no-nested-interactive` (`scripts/oxlint-plugins/no-nested-interactive-plugin.ts`, registered in `.oxlintrc.json`).
- **Vendor Inter is overridden with `inherit`.** Upstream's button CSS and the copied menu style values hardcode `Inter`; the app sets both to `inherit` so controls follow the surrounding surface — JetBrains Mono on app pages, Inter on the Inter-based landing page (`app/ui/scaffold-home-page.tsx`). Keep new control styles on `inherit` (or the theme token), not an upstream font literal.
- **Breadcrumbs are app-owned.** `app/ui/breadcrumbs.tsx` renders the trail directly: the vendor breadcrumbs component was deleted in the 0.11 → 0.12 cleanup (#11986), so there is no vendor component to wrap. It uses theme tokens — see `remix3-theme-conformance` and `remix3-css-and-layout` — and the document shell maps an explicit `data-theme` to `color-scheme`, so any remaining vendor `light-dark(...)` palettes follow the app theme.
- **Menus use primitives, styled by an app wrapper.** Context menus import `MenuList`/`MenuItem` from `app/ui/theme/menu/index.tsx` and `onMenuSelect` from `@remix-run/ui/menu`, inside browser clientEntries. Since source `ab07c1d8` (2026-11-26, #12170) `menu.popover()` throws unless a matching `menu.PopoverContext` ancestor exists, so the wrapper owns that context (and must keep it when portaling); `MenuList` now wraps the surface in `menu.Portal` so CSS z-index stacking contexts cannot trap it. The popover is no longer a native popover: style visibility/motion with `[data-open]` and `[data-state="open"|"closed"]`, never `:popover-open`, `beforetoggle`/`toggle`, or `::backdrop`. `app/ui/theme/menu/popover-styles.ts` keys the transition on `data-state` (with a reduced-motion opt-out); the old `:not(:popover-open)` rule left the open surface at `pointer-events: none` and made e2e menu clicks fall through to the table. Portaled menus mean browser tests must query `document`, not the render container. **Stacking contract:** surfaces portal to `document.body` with `z-index: calc(var(--rmx-layer-base, 0) + var(--rmx-layer-order, 0))` (small: 2, 4, …), so the shell's `app/ui/document.tsx` wraps app content in an `isolation: isolate` stacking context (`[data-app-content]`). Keep that wrapper around `{children}` — without it the app's own z-index layers (sticky nav 100, grid overlays 2–20) paint above portaled menus and `dialog.Portal`. `uploads-context-menu.test.e2e.ts` pins the computed isolation.
- **Menu focus is app-visible; popover restoration is not.** Since #12470 (source `0bf53f10`) `popover.surface()` restores its hide target only when focus is still inside the closing branch or has fallen back to `document.body`. `menu.popover()` passes `restoreFocusOnHide: false`, so that fix does not reach menus; `MenuList` must not opt into vendor popover focus restoration itself. The menu root still calls `closeAll()` with `focusRoot: true` (`@remix-run/ui` `src/menu.tsx` at this pin), so an outside press returns focus to the trigger after the close transition. That is current vendor behavior — do not add a focus fight in the wrapper unless upstream exposes the dismissal reason (`outside-click` vs selection/Escape).
- **Responsive menu items must sync `hidden`, and the item style must keep `hidden` hidden.** `menu.item()` decides interactability from each item's DOM `hidden` property (`@remix-run/ui` `src/menu.tsx`), not computed style: a media-query `display: none` still leaves the item in Arrow/Home/End navigation and Enter activates it. Fold it by syncing `hidden` to the same `matchMedia` breakpoint as the visible toolbar controls — a browser-only `createMixin(setup, { ssr: false })()` wired on `insert`/`change` with `handle.signal` cleanup. A zero-argument `createMixin` factory must be invoked (`createMixin(...)()`) to produce a descriptor; passing the factory itself into a mix array is a TS2322. The author `display: flex` on the shared item descriptor also beats the UA `[hidden]` rule, so the menu wrapper carries `&[hidden] { display: none }` (mechanism: `references/remix3-css-and-layout/css-and-layout.md`). App instance: `app/actions/lists/public/lists-touch-menu.ts`; `/lists` menu specifics live in `references/remix3-client-entries/client-entries.md`.
- **Menu selection settles asynchronously.** `activateItem()` flashes the item (~60 ms), closes the tree, and returns to idle in a later update. A browser test that reopens immediately after `aria-expanded` turns false can have the trigger click ignored — poll/retry the open instead of clicking once.
- **The appointment title fields are the `@remix-run/ui/autocomplete` pilot.** `app/ui/appointment-title-autocomplete.browser.tsx` is a client entry wrapping `autocomplete.Context` with the app input mixins and server-provided distinct titles (`listAppointmentTitleSuggestions` in `app/data/appointments.ts`). It is used by the admin create/edit panel and the `/appointments/new` wizard step 2; the wizard passes `touch` for the 16px/44px phone sizing and scopes suggestions to the signed-in user's appointments (queried per request, not cached), while the admin panel sees all titles (cached 60 s and cleared on create/update/delete). The input's own value submits (free text stays valid); `onQueryChange` filters the suggestions and `autoHighlight` makes Enter select the top match. On selection the local filter resets so the next open shows the full list; the admin form keys the entry by row id so switching edited rows reseeds `defaultValue`. Query the portaled `[role="listbox"]`/`[role="option"]` from `document` in tests (`app/ui/appointment-title-autocomplete.test.browser.tsx`). Both autocomplete surfaces reuse `app/ui/autocomplete-popup-styles.ts`; keep a new autocomplete on the shared popup/list/option styles instead of copying descriptors into the entry (the 2026-12-14 §04 re-audit removed a duplicate copy from `appointment-title-autocomplete.browser.tsx`). Do not model this as a combobox: there is no hidden committed value.
- **Select/combobox/listbox commit selections immediately; the flash APIs are gone.** Since #12262 (source `9345dc17`) `select` and `combobox` show the chosen label while the popup starts closing and dispatch their change events after the label and hidden form value update, and `combobox` selects its input text immediately. `select.Context.labelSwapDelayMs`, `listbox.Context.flashSelection`/`selectionFlashAttribute`/`onSelectSettled`, and the `data-select-flash`/`data-combobox-flash`/`data-listbox-flash` attributes were removed; `ListboxRef.select()`/`selectActive()` return `void`, and `onSelect` runs synchronously before the component renders the new value. The app does not import these primitives today, so there is no migration to apply. If one is adopted: put async work in an awaitable `onSelect` (not a settled callback), set a closing popup's open state before awaiting so later highlight/navigation requests are ignored, and read rendered DOM/form values after `await handle.update()` rather than inside `onSelect`. The vendor changeset is `packages/ui/.changes/minor.selection-immediate-commit.md`; the pin-history entry for `9345dc17` records the app clearance.
- **The vendor dialog now survives frame reloads.** Since #12260 (source `0bf53f10`) it reapplies `inert`/`aria-hidden` when a named-frame reload strips them, holds the scroll lock in an adopted `@layer rmx` stylesheet (replacing `<html>` attributes cannot unlock the page), and restores the modal's last focused control after client navigation resets focus to `body` (respecting disabled initial focus and interactive Toast regions). `app/ui/confirm-delete.test.browser.tsx` pins the lock/shield recovery; do not add app-level repair.
- **Confirmations are shell-owned and use `@remix-run/ui/dialog`.** `ConfirmDelete` is mounted once beside `ToastHost` in `app/ui/document.tsx`, keeps the `requestConfirm`/`requestConfirmDecision` event bridge, and renders through `dialog.Portal` with `role="alertdialog"`, `data-state` motion, and vendor focus/dismissal handling. Native `<dialog>` remains for the nav drawer and the lists help/target-picker dialogs, where the platform top layer and Back/`CloseWatcher` behavior are still preferable; do not migrate those just to share a stack.
- **Toasts stay app-owned; `@remix-run/ui/toast` is not adopted.** Since #12084 the build ships a toast primitive (`@remix-run/ui/toast`; the installed `dist/toast.d.ts` is the API). It is a *component system*: `createToastManager()` returns a browser-only manager (`add`/`close`/`closeAll`; `items` newest-first with id/revision; `timeout` starts when presented; `announcement` overrides the spoken title/description), `Context` renders the manager's items and must be **mounted in a component tree**, `root` provides a labelled keyboard-reachable region, `ItemContext`+`item` add dialog semantics/focus recovery/an optional countdown, `title`/`description`/`close` bind consumer-authored markup, and the consumer owns positioning and styling. This app keeps its own renderer but now has the document-level host the earlier note said was missing: `app/ui/toast.ts` is only the imperative `showToast(message, tone)` API, which dispatches `app:toast-request` on `document`; `app/ui/toast-host.browser.tsx` is the single shell `clientEntry` (mounted by `app/ui/document.tsx`) that owns the viewport, call-order stack, error/success theme tones, live-region roles (`alert`/`status`), and the 3.5 s display + 300 ms exit timers, and renders through `OverlayPortal` into `#app-overlay-root` (outside the page scroller and every frame, so toasts survive frame swaps). The stack is non-interactive: the viewport and every toast stay `pointer-events: none` so toasts never block the chrome underneath (no close button, pause-on-hover, or countdown), each toast is bounded to `min(28rem, calc(100vw - 2rem))` with `box-sizing: border-box` and `overflow-wrap: anywhere`, and a burst keeps only the newest three messages (`MAX_TOASTS = 3`), dropping older toasts immediately and clearing their timers/entrance `requestAnimationFrame`. Its callers are the appointment grid and its helpers (`app/ui/appointment-grid.browser.tsx`, `app/ui/appointment-grid-lib.ts`) and the types panel (`app/ui/appointtype-panel.browser.tsx`), which are independent islands that can be mounted on the same page; the shell host is what keeps one stack across them. There is no close button, title/description split, pause-on-hover, or countdown. Adopting the vendor manager is now a host-internal swap rather than a placement change, but it would still add UX the app does not have; revisit only if the product wants that, and keep the German strings. `app/ui/toast.test.browser.tsx` pins the host contract (overlay-root destination, one viewport, call-order stacking, newest-three cap, long-message width, click-through pointer-events, tone/role split, timeout removal), `app/ui/toast-host.test.e2e.ts` proves the shell host is mounted and receives the bridge event, and `app/ui/toast-frame-survival.test.e2e.ts` proves a toast survives an appointment-content week swap without a document reload.

## Focusable-disabled buttons and button-like rows (`@remix-run/ui/button`)

**Source:** installed `@remix-run/ui` 0.16.0 (`src/button.ts`, `src/button/README.md`) at pin `9ab112e2`; the vendor mixin landed in #12482.
**Extracted:** 2026-12-04
**Context:** A native `<button>` must stay focusable/hoverable while disabled (blocked row action, in-flight state, a `title` that explains why), or a non-button row must behave like a button. This app's `app/ui/theme/button.ts` is styling only; `buttonBehavior` is behavior only.

### Problem

Native `disabled` drops a control from the tab order and suppresses pointer/hover behavior, so a blocked action's reason (`title`, `aria-label`) becomes unreachable exactly when it matters. Hand-rolling `aria-disabled="true"` + `type={blocked ? 'button' : 'submit'}` keeps the control reachable but leaves activation guarding to each handler. The app's styled `button()` wrapper cannot absorb the behavior: it is used app-wide and owns only attributes/styles plus the `type="button"` default.

### Solution

Import with an alias so it cannot be confused with the app's styled helper:

```tsx
import { button as buttonBehavior } from '@remix-run/ui/button'
```

Native button, disabled by props:

```tsx
<button
  type={blocked ? 'button' : 'submit'}
  mix={[
    table.actionSeg, // app styling (unchanged)
    buttonBehavior({ disabled: blocked, focusableWhenDisabled: true }),
    blocked ? actionSegDisabledStyle : undefined, // app disabled look
  ]}
  aria-label={reason}
  title={reason}
>
```

- `focusableWhenDisabled: true` emits `aria-disabled="true"` and `data-disabled=""`, strips native `disabled`, and keeps the button tabbable/hoverable.
- Activation is suppressed in the capture phase (`click`, `pointerdown`, `mousedown`, form `submit` whose `submitter` is the button) and Enter/Space are `preventDefault`ed. Same-target sibling `on('click')` handlers are blocked in Chromium and Firefox even though the mixin's nested descriptors are appended after them (verified `app/actions/admin/public/admin-delete-past-button.test.browser.tsx`, `lists-bulk-actions.test.browser.tsx`).
- `disabled` may be passed as the option (remove the prop) or kept as `disabled={…}` with `buttonBehavior({ focusableWhenDisabled: true })` (README pattern; the mixin strips it). Pick one style per file.
- Keep a non-submitting `type` for blocked actions. In a **server-only** module (the admin users page, the appointments wizard markup) the attributes render, but the guards only hydrate inside a `clientEntry`; the conditional `type` is the no-hydration guard.
- Non-button host: `buttonBehavior()` adds `role="button"`, `tabIndex=0`, and Enter/Space activation that dispatches a bubbling `click`. Apply it only while the host contains no input (e.g. `editingId === t.id ? undefined : buttonBehavior()`), add a themed `&:focus-visible` outline, and give it an `aria-label`/title naming the action. Do not put it on links (`buttonLink()` anchors) or menu items/options/checkboxes.

### Styling and selector fallout

- Keep the app styling wrapper; do not replace `table.actionSeg`, `actionSegDisabledStyle`, or `button({ tone })`.
- Any CSS keyed only on `:disabled` must cover the new state: `&:disabled, &[aria-disabled="true"]` (keeps native and focusable states styled). `data-disabled` is always present while disabled, as an empty-string presence marker, so `&[data-disabled]` also works (`grid-refresh-button.tsx`).
- Code that finds an enabled action with `button:not(:disabled)` must also exclude `[aria-disabled="true"]`; otherwise it can focus a focusable-disabled control (`lists-view.tsx` kebab first-action focus).
- `aria-disabled` is what the app's upstream/base styles already target (`app/ui/theme/button.ts`); no visual change is expected beyond the absence of the UA disabled styling.

### App sites (2026-12-04)

- `app/ui/admin-users-page.tsx` — self-row deactivate/delete blocked actions (server-only page; conditional `type` retained).
- `app/actions/admin/public/admin-delete-past-button.tsx` — disabled with an explanatory `title`.
- `app/actions/lists/public/lists-view.tsx` — header add/duplicate/discard/save, More-menu clear actions, bulk-bar copy/done actions, desktop and touch move up/down; `lists-styles.ts` `iconActionStyle` gained the `[aria-disabled]` selector.
- `app/actions/client/public/grid-refresh-button.tsx` — in-flight refresh keeps focus; style hook is now `&[data-disabled]`.
- `app/ui/appointtype-panel.browser.tsx` — resting type rows are `role="button"`/tabbable with Enter/Space rename; the mixin is omitted while the inline input is open.

Not convertible without a refactor (imperative `.disabled` outside a component render): appointments wizard submit (`appointments-new-step2.browser.tsx:8`), offering-configs "Zeiten übertragen" (`week-rule-presets.browser.tsx:75`), uploads dropzone/bulk buttons, agent streams/approval cards. Those need a `clientEntry`-owned control or a hand-rolled `aria-disabled` + capture guard.

### Testing

- Server/render assertion: the blocked control has `aria-disabled="true"`, `data-disabled`, `type="button"`, no native `disabled`, and still carries the reason string. Assert per button tag, not row-wide counts.
- Browser test: `button.disabled === false`, `tabIndex === 0`, and `button.click()` does not run the action (no fetch/confirm/submit); toggling the state back removes `aria-disabled` and the action works.
- E2E: Playwright treats `aria-disabled="true"` as "element is not enabled", so `locator.click()` retries and times out. Focus + `page.keyboard.press('Enter'/'Space')` works for the keyboard path; for a pointer-path click use `page.evaluate(() => element.click())`. Tab still reaches the control (`admin-grid-floating-actions.test.e2e.ts`).

## Component context and stable ids

`handle.context`, `handle.id`, and `TypedEventTarget` are vendor component-tree APIs documented in guide 04 §"Props, local state, context, and updates"; the app has **zero** uses of them (re-checked 2026-12). Do not confuse `handle.context` with the server request context (`remix/middleware/async-context` `getContext()` and middleware `context.set`/`get`), which is what `app/ui/document.tsx` and the asset-entry middleware use. If a new reusable control needs descendant context or a per-instance DOM id, treat it as new surface and drive it with a browser test.

## When to Use

- Adding a styled button/input or an `@remix-run/ui` primitive (select/accordion/menu/tabs) to a page and choosing between app-owned styling and a primitive.
- Deciding whether to use a vendor `remix/component` component, wrap it (as with button), or replace it (as with breadcrumbs).
- A link styled as a button silently submits/reloads the surrounding form, or an untyped `button()` control starts submitting a form after a vendor bump.
- Moving from an app-owned control to a primitive when custom markup or behavior is needed.
- A disabled button must remain focusable/hoverable because its `title`/`aria-label` explains the block, or because disabling it mid-request would drop focus.
- A clickable row/div should gain button semantics without becoming a real `<button>` (no nested input at rest).
- A CSS rule or focus query still assumes native `disabled` after adopting `buttonBehavior`.
- Adding a transient error/success message (toast): the app's `showToast` → shell `ToastHost` pipeline versus the vendor `@remix-run/ui/toast` component system, and what a migration would require.

## Reference

- `node_modules/remix/guides/04-rendering-ui.md` §"Styling with css and dynamic style values" (including the single-use-inline / extract-at-second-use placement rule), §"Cascade layers and app-owned design tokens", §"Optional headless UI primitives"
- `node_modules/.pnpm/@remix-run+ui@*/node_modules/@remix-run/ui/README.md` — per-subpath primitives API (the aliased `remix/src/ui` path no longer exists); `src/button/README.md` + `src/button.ts` for `buttonBehavior`
- `app/ui/theme/button.ts`, `app/ui/breadcrumbs.tsx`, `app/ui/toast.ts` + `app/ui/toast-host.browser.tsx` (with `app/ui/toast.test.browser.tsx` and `app/ui/toast-host.test.e2e.ts`)
- Button-behavior app sites: `app/ui/admin-users-page.tsx`, `app/actions/admin/public/admin-delete-past-button.tsx`, `app/actions/lists/public/lists-view.tsx`, `app/actions/client/public/grid-refresh-button.tsx`, `app/ui/appointtype-panel.browser.tsx`

---

## Remix 3 Rendering: Document Shell, Asset Entry, and Raw HTML

**Source:** installed guide `node_modules/remix/guides/04-rendering-ui.md` — §"Rendering pages through request context", §"Document shells, head content, and HTML responses", §"Raw HTML with unsafeHTML"; `node_modules/remix/src/html-template/README.md`.

**Consolidated:** 2026-12-12 from `document-shell-and-asset-entry.md` and `rendering-html.md`; app seams and failures invisible to `tsc` are kept, vendor API detail stays in the installed docs.

### Document Shell and Asset Entry

**Source:** installed guide `node_modules/remix/guides/04-rendering-ui.md` — §"Rendering pages through request context" and §"Document shells, head content, and HTML responses".

**Extracted:** 2026-09-26
**Revalidated:** 2026-12-14 against source `8493fd30` (`remix` 3.4.0). Guide 04's document-shell sections last changed at `eaa28493` (#12509): the `Document` example now receives a required `scriptEntry: ScriptEntry` prop and resolves it with `assets.getScriptEntry(...)` on each request instead of importing a module-level entry. The chapter changed again at `8493fd30` (#12535), but only in the styling and cascade-layer sections; the document-shell text is unchanged, so this clearance still holds. Re-checked `app/ui/document.tsx`, `app/middleware/asset-entry.ts` (frame skip, entry-failure policy), `app/router.test.ts:176`, and `app/ui/document-shell.test.ts`; the app resolves the entry per request through context, keeps the browser entry script in `<head>`, and emits one managed import map. The 2026-12-14 §04 re-audit fixed the last document-shell omission: `requireAdmin`'s default 403 page passed a bare node to `context.render`, producing a head-only fragment with no `<html>`, theme variables, import map, or entry script; document navigations now wrap `renderForbiddenPage()` in `Layout`, while `X-Remix-Frame: true` requests still get the bare panel. `app/middleware/admin-area.test.ts` pins both shapes.

**Context:** Editing the shared document shell, adding head tags/preloads/styles, wiring the browser entry script or import map, or returning a rendered page with a status/headers.

#### Problem

The guide's starter keeps the shell in `app/actions/document.tsx` and passes it a `scriptEntry` resolved per request. In this app the shell is `app/ui/document.tsx` and the entry is request-scoped middleware state, so following the guide's prop signature literally would create a second shell and a per-component asset lookup instead of the one entry the page already resolves.

#### Solution

Use the guide for the head/shell rules; wire them to these app seams.

- **Shell component:** `app/ui/document.tsx` exports `Document` (the shared shell; AGENTS.md notes `app/ui/` owns it). Page modules render their content inside it rather than each building `<html>`/`<head>`.
- **Entry data:** `getAssetEntry()` from `app/middleware/asset-entry.ts` returns `{ href, importMap, preloads }`. The `loadAssetEntry` middleware computes it on each document request with `assetServer.getScriptEntry(defaultScriptEntry)` (`app/assets.ts`'s `assetServer`), then stores it on a context key. There is no `scriptEntry` export on `app/assets.ts` as older guide builds showed, and no `scriptEntry` prop on this app's `Document`; reading the context key is equivalent to the guide's per-request resolution.
- **Head wiring:** render `<ImportMap value={entry.importMap} />`, a nonced `modulepreload` link per `entry.preloads` href, and the browser entry script — all in `<head>`, as the chapter's head-content list requires. The entry script uses `entry.href` **with** `nonce={getCspNonce()}` and the fallback `routes.assets.href({ path: 'app/assets/entry.tsx' })`; it is a module script, so it stays deferred. `render()` inherits the request nonce for the generated import map — do not pass it manually. `app/ui/document-shell.test.ts` pins the head placement.
- **Frames skip the entry:** `loadAssetEntry` only loads when `context.request.headers.get('X-Remix-Frame') !== 'true'`. Do not assume `getAssetEntry()` is populated in a fragment/frame render — keep global head, import-map, and preload work on document responses.
- **Entry failures:** an HTML document whose entry cannot be loaded fails loudly (the middleware throws, so the server answers 500) instead of shipping without an import map; non-document responses are reported through the request logger and still served.
- **CSP nonce:** authored inline `<script>`/`<style>` and modulepreloads carry `getCspNonce()` (`app/middleware/security-headers.ts`); the generated import map gets the nonce from `render()`. See `security-gotchas/security-middleware.md` before adding another inline script or style.
- **Per-page head:** `Document` accepts `head?: RemixNode` and renders it inside `<head>`. Pass page-specific `<style>`/`<link>`/`<meta>` there (home: `head={<HomeStyles />}`); do not put `<style>` in page body.
- **Explicit theme:** the shell emits `data-theme="dark"|"light"` for a cookie choice and the standalone bootstrap in `app/ui/theme-bootstrap.ts` does the same for localStorage, then maps it to `color-scheme` (`html[data-theme="dark"] { color-scheme: dark }`). Auto mode leaves the attribute off and uses the `light dark` meta. This keeps vendor `light-dark(...)` palettes (menus/buttons) aligned with `data-theme`. The bootstrap is a string so `app/ui/theme-bootstrap.test.browser.tsx` executes exactly what `Document` renders.
- **Server panel entrance:** `app/ui/mixins/panel-entrance.ts` (`panelEntrance`) uses the shell's `app-panel-enter` keyframes. `animateEntrance` from `@remix-run/ui/animation` is `ssr: false` and only runs inside a `clientEntry`; do not apply it to plain server page components.
- **View Transitions:** the shell opts full documents into cross-document transitions with `@media (prefers-reduced-motion: no-preference) { @view-transition { navigation: auto; } }`. Chrome 126+, Safari 18.2+, and the pinned Playwright Firefox 162 animate; older engines without cross-document support ignore the rule and navigate normally. Only real document navigations participate (login/logout, `data-rmx-document` links), never frame swaps. Persistent chrome carries unique names: `app-header` on the main nav (`app/ui/main-nav.tsx`) and `app-sidebar` on the shared sidebar shell (`app/ui/sidebar-layout.tsx`). Same-document theme VT lives in `app/ui/theme-toggle.browser.tsx` behind a feature check + reduced-motion guard. Asset target/floor and tests: AGENTS.md § Browser Support Floor, `references/remix3-animation/gotchas.md` § View Transitions.
- **Response pipeline:** `createHtmlResponse()` (guide §"Document shells, head content, and HTML responses") preserves or prepends `<!DOCTYPE html>` and sets `Content-Type: text/html; charset=UTF-8` unless supplied — note the app test comment at `app/router.test.ts:176` that it always adds the doctype. `context.render(tree, { status, headers })` adds a status/headers (guide §"Rendering pages through request context").
- **Middleware pages need the shell too:** `context.render()` does not add `<html>`, the theme, the import map, or the entry script; those live in `Document`. A middleware that renders a page for a browser navigation must wrap the node in `Layout`/`Document` (frame subrequests stay bare). Regression: `app/middleware/admin-area.test.ts` asserts the customer 403 document and frame fragment.

### Rendering HTML Outside Components and Raw-HTML Props

Vendor API detail stays in `node_modules/remix/src/html-template/README.md` and guide 04 §"Raw HTML with unsafeHTML"; this section keeps only the app seams and the failures that are invisible to `tsc`.

#### Standalone HTML (`remix/html-template`)

Use the `html` tagged template and coerce it with `String()` when returning a `Response` outside the render pipeline:

```ts
import { html } from 'remix/html-template'

return new Response(
  String(html`<!doctype html><html lang="de"><head>...</head><body>...</body></html>`),
  { status: 500, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
)
```

- The live 500 page is `renderServerError()` in `app/utils/server-handler.ts` (returned by `server.ts` and `server.bun.ts`); mirror it when adding sibling error pages.
- Top-level responses emit a complete `<!doctype html>` document with inline CSS; frame responses (e.g. the 401 fragment) emit a bare element. Outside the component system, `--rmx-*` variables and `css()` are unavailable — use hardcoded light-mode values for transient pages.
- Keep the outermost crash handler static and interpolation-free so a module-system failure cannot cascade.
- **Do not lose escaping on refactor.** Replacing `html\`<p>${value}</p>\`` with `'<p>' + value + '</p>'`, `.join()`, or a raw template literal silently removes auto-escaping. If a locale/i18n extraction moves away from the tagged template, wrap every interpolated value in an explicit `esc()`; adversarial test values are the guard.

#### Raw-HTML props require `unsafeHTML()`

`remix/component` accepts `innerHTML`, iframe `srcDoc`/`srcdoc` only as opaque values from `unsafeHTML()`; `outerHTML` is rejected outright because the reconciler owns the element. The value authorizes rendering but does **not** sanitize — keep escaping and trust decisions at the call site. The app's only raw-HTML prop site is `app/ui/theme/runtime.ts`; other `innerHTML` hits are DOM assignments and are unaffected.

```ts
createElement('style', {
  nonce: handle.props.nonce,
  innerHTML: unsafeHTML(escapeStyleText(cssText)),
})
```

`createElement(type, props?: ElementProps, ...)` types props as `Record<string, any>`, so a plain string still compiles and fails only at render time (`Framework invariant: Invalid innerHTML prop: expected a value created with unsafeHTML()`). A mixin that returns `children`/`innerHTML`/`srcDoc`/`srcdoc`/`outerHTML` has those props stripped and logs `mixins must not return children or raw HTML props`; render the host element instead. The server and browser paths both normalize through `vnode.ts`/`vdom.ts` at the installed pin; guide 04 owns the current enforcement details.

### When to Use

- Adding `title`/`meta`/og tags, modulepreloads, global styles, or the entry script.
- Debugging a missing/unpopulated import map or entry in a frame fragment, or returning a rendered page with a non-200 status or custom headers.
- A standalone error/rate-limit page returns HTML from `new Response()`, or an i18n refactor replaces the `html` tagged template.
- `Framework invariant: Invalid innerHTML prop` (or the `srcDoc`/`srcdoc`/`outerHTML` variants) after a preview bump; migrating a raw-HTML prop or a mixin that returns one.

### Reference

- `node_modules/remix/guides/04-rendering-ui.md` §"Rendering pages through request context", §"Document shells, head content, and HTML responses", §"Raw HTML with unsafeHTML"
- `node_modules/remix/src/html-template/README.md`
- `app/ui/document.tsx`, `app/middleware/asset-entry.ts`, `app/middleware/security-headers.ts`, `app/utils/server-handler.ts`, `app/ui/theme/runtime.ts`
- `app/ui/document-shell.test.ts` (head placement: import map, preloads, entry script, generated styles)

---

## JSX Attribute Conventions

**Source:** consolidated from `remix3-svg-attributes`, `remix3-jsx-attribute-rename-blind-spot`

**Validated:** 2026-11-25 against preview release `v0.0.20261125-main-24311e52` / source `24311e52` (`remix` 3.3.0, `component` 1.3.0, `ui` 0.14.0); the SVG normalization below was re-checked empirically against the installed `renderToString()`, and the boolean `aria-*`/`data-*` and `data-rmx-*` reads were re-pinned after #12183 shifted `navigation.ts`.
**Context:** Attributes in `remix/component` JSX — SVG naming, boolean `aria-*`/`data-*` serialization, and runtime-renamed `data-rmx-*` props.

### SVG attributes: prefer kebab-case

App code should write native kebab-case (`stroke-width`, `stop-color`). The runtime also normalizes React-style camelCase SVG props, so `strokeWidth` is **not** silently broken at this pin: `normalizeAttributeName()` kebab-cases props matching the compact `SVG_KEBAB_PROP` regex (`@remix-run/component` `src/runtime/vdom.ts:3993`, normalization at `:3997-4002`; #12433 replaced the former canonical allowlist with this fallback), while canonical camelCase SVG attributes (`viewBox`, `clipPathUnits`, `stdDeviation`) pass through verbatim. Prefer the native spelling anyway — it is the actual attribute, independent of the regex, and reads the same as the emitted markup.

```tsx
// Works, but not the app convention — use the native spelling below.
<svg strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
  <stop stopColor="#6366f1" />
</svg>

// ✅ Native SVG convention
<svg stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
  <stop stop-color="#6366f1" />
</svg>
```

Verified at `d0a8767a` with `renderToString()`: `<svg stroke-width="2" viewBox="0 0 10 10" stop-color="red" xlink:title="Star"><use href="#icon"></use></svg>`.

**`<use>` / xlink:** `xlinkHref` and `xlink:href` normalize to SVG2 `href` (`vdom.ts:3996`), so pass `href` directly in app code. The other camelCase xlink props (`xlinkTitle`, `xlinkShow`, `xlinkRole`, `xlinkArcrole`, `xlinkActuate`, `xlinkType`) become `xlink:*` and are set in the XLink namespace in the browser (`PREFIXED_SVG_PROP` at `:3990`, mapping at `:3997-3998`); for scripts, write `href` rather than hand-rolling the namespaced legacy attribute. The app's glyph (`app/ui/theme/glyph/glyph.tsx`) passes `href` directly, and `app/ui/password-toggle.script.ts` writes only `href`.

Common renames: `strokeWidth`→`stroke-width`, `strokeLinecap`→`stroke-linecap`, `strokeLinejoin`→`stroke-linejoin`, `strokeMiterlimit`→`stroke-miterlimit`, `fillOpacity`→`fill-opacity`, `strokeOpacity`→`stroke-opacity`, `strokeDasharray`→`stroke-dasharray`, `stopColor`→`stop-color`, `stopOpacity`→`stop-opacity`, `clipRule`→`clip-rule`, `fillRule`→`fill-rule`.

### Attribute renames are invisible to typecheck and render tests

`remix/component`'s JSX runtime types props as `ElementProps = Record<string, any>` (`@remix-run/component` `src/runtime/vnode.ts:20` at source `9ab112e2`; #12435 moved `core/vnode.ts` up to `runtime/vnode.ts`), so every attribute is accepted on any intrinsic element. Consequences:

- Typos, removed attributes, and renames compile cleanly.
- Server-render assertions pass because they check what the component **emits**, not what the runtime **reads**.
- Breakage surfaces only when the real browser runtime runs.

Real case: the runtime renamed frame-navigation attributes from `rmx-*` to `data-rmx-*` (commit `0839bbf77`, beta.11). The app still emitted bare `rmx-*` in 129 places; typecheck and all tests passed while frame navigation was silently dead.

When a runtime contract changes, verify at the runtime layer:

1. **Grep the active installed package**, not the source or a stale `.pnpm` copy — resolve the one `remix` links:
   ```bash
   UI=$(dirname "$(node -e "console.log(require.resolve('@remix-run/component/package.json',{paths:[require.resolve('remix/package.json')]}))")")
   rg -n "getAttribute\('data-rmx" "$UI/dist/runtime/navigation.js"
   ```
2. **Sweep for stale attributes** with a negative lookbehind so `data-rmx-*` is excluded:
   ```bash
   rg -n '(?<!data-)rmx-(target|src|document|history|reset-scroll|preserve-dom)' app/ -P
   ```
3. **Add a focused render test** asserting the new attribute name is emitted.
4. **Exercise the real flow in a browser** — the only layer that proves the runtime reads it.

Current reads (source `9ab112e2`): `data-rmx-target` is typed on `FormHTMLProps` (`src/runtime/dom.ts:2309`, also on anchors/buttons at `:1792`), navigation reads `data-rmx-document` at `src/runtime/run.ts:1111`/`:1130` (link/form) and `data-rmx-target`/`-src`/`-reset-scroll`/`-reset-focus`/`-history` at `:1158-1165` (`dist/runtime/run.js:857-896`), and `data-rmx-preserve-dom` is in `src/runtime/diff-dom.ts:41`.

### Boolean `aria-*` / `data-*` values

Since remix #12152, `true`/`false` on `aria-*`,
`data-*`, and the MathML booleanish attributes serialize to `"true"`/`"false"`
on **both** the server and the browser. Before that, SSR emitted an empty
attribute for `true` and omitted `false`, while the browser runtime wrote
strings — hydration changed the DOM, and pre-hydration ARIA state was wrong.
`data-rmx-document`/`data-rmx-preserve-dom` remain presence-based (true =
empty, false = omitted), as does `popover`; plain boolean host props
(`disabled`, `hidden`, …) are still presence-only. `value` is stringified like
`aria-*`/`data-*` — `value={true}` renders `value="true"`, so do not use a
boolean `value` for presence/absence.

Consequences:

- A bare JSX marker (`data-foo`) now renders `data-foo="true"`. Tests that
  assert `getAttribute('data-foo') === ''` must switch to `hasAttribute`.
- Boolean ARIA is safe: `aria-expanded={menuOpen}` renders `"true"`/`"false"`
  in SSR and survives hydration. Prefer it over a string ternary.
- Presence selectors (`[data-foo]`) keep working; value selectors can use
  `[aria-expanded="true"]`.

App seams: `app/actions/lists/public/lists-view.tsx` passes boolean
`aria-pressed`/`aria-expanded`; `app/actions/lists/lists-sidebar-menu.test.e2e.ts`
asserts focus through the bare `data-list-menu-button` marker, now via
`hasAttribute`.
