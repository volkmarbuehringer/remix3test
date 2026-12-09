# Focusable-disabled buttons and button-like rows (`@remix-run/ui/button`)

**Source:** installed `@remix-run/ui` 0.15.0 (`src/button.ts`, `src/button/README.md`) at pin `9681e820`; the vendor mixin landed in #12482.
**Extracted:** 2026-12-04
**Context:** A native `<button>` must stay focusable/hoverable while disabled (blocked row action, in-flight state, a `title` that explains why), or a non-button row must behave like a button. This app's `app/ui/theme/button.ts` / `upstream-button.ts` is styling only; `buttonBehavior` is behavior only.

## Problem

Native `disabled` drops a control from the tab order and suppresses pointer/hover behavior, so a blocked action's reason (`title`, `aria-label`) becomes unreachable exactly when it matters. Hand-rolling `aria-disabled="true"` + `type={blocked ? 'button' : 'submit'}` keeps the control reachable but leaves activation guarding to each handler. The app's styled `button()` wrapper cannot absorb the behavior: it is used app-wide and owns only attributes/styles plus the `type="button"` default.

## Solution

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

## Styling and selector fallout

- Keep the app styling wrapper; do not replace `table.actionSeg`, `actionSegDisabledStyle`, or `button({ tone })`.
- Any CSS keyed only on `:disabled` must cover the new state: `&:disabled, &[aria-disabled="true"]` (keeps native and focusable states styled). `data-disabled` is always present while disabled, as an empty-string presence marker, so `&[data-disabled]` also works (`grid-refresh-button.tsx`).
- Code that finds an enabled action with `button:not(:disabled)` must also exclude `[aria-disabled="true"]`; otherwise it can focus a focusable-disabled control (`lists-view.tsx` kebab first-action focus).
- `aria-disabled` is what the app's upstream/base styles already target (`app/ui/theme/upstream-button.ts:66`, `app/ui/theme/button.ts:124`); no visual change is expected beyond the absence of the UA disabled styling.

## App sites (2026-12-04)

- `app/ui/admin-users-page.tsx` — self-row deactivate/delete blocked actions (server-only page; conditional `type` retained).
- `app/actions/admin/public/admin-delete-past-button.tsx` — disabled with an explanatory `title`.
- `app/actions/lists/public/lists-view.tsx` — header add/duplicate/discard/save, More-menu clear actions, bulk-bar copy/done actions, desktop and touch move up/down; `lists-styles.ts` `iconActionStyle` gained the `[aria-disabled]` selector.
- `app/actions/client/public/grid-refresh-button.tsx` — in-flight refresh keeps focus; style hook is now `&[data-disabled]`.
- `app/ui/appointtype-panel.browser.tsx` — resting type rows are `role="button"`/tabbable with Enter/Space rename; the mixin is omitted while the inline input is open.

Not convertible without a refactor (imperative `.disabled` outside a component render): appointments wizard submit (`appointments-new-step2.browser.tsx:8`), offering-configs "Zeiten übertragen" (`week-rule-presets.browser.tsx:75`), uploads dropzone/bulk buttons, agent streams/approval cards. Those need a `clientEntry`-owned control or a hand-rolled `aria-disabled` + capture guard.

## Testing

- Server/render assertion: the blocked control has `aria-disabled="true"`, `data-disabled`, `type="button"`, no native `disabled`, and still carries the reason string. Assert per button tag, not row-wide counts.
- Browser test: `button.disabled === false`, `tabIndex === 0`, and `button.click()` does not run the action (no fetch/confirm/submit); toggling the state back removes `aria-disabled` and the action works.
- E2E: Playwright treats `aria-disabled="true"` as "element is not enabled", so `locator.click()` retries and times out. Focus + `page.keyboard.press('Enter'/'Space')` works for the keyboard path; for a pointer-path click use `page.evaluate(() => element.click())`. Tab still reaches the control (`admin-grid-floating-actions.test.e2e.ts`).

## When to Use

- A disabled button must remain focusable/hoverable because its `title`/`aria-label` explains the block, or because disabling it mid-request would drop focus.
- A clickable row/div should gain button semantics without becoming a real `<button>` (no nested input at rest).
- A CSS rule or focus query still assumes native `disabled` after the migration.

## Reference

- `node_modules/@remix-run/ui/src/button/README.md`, `src/button.ts`
- `app/ui/admin-users-page.tsx`, `app/actions/admin/public/admin-delete-past-button.tsx`, `app/actions/lists/public/lists-view.tsx`, `app/actions/client/public/grid-refresh-button.tsx`, `app/ui/appointtype-panel.browser.tsx`
- `remix3-css-and-layout/floating-row-actions.md` (blocked row actions), `remix3-rendering-ui/first-party-ui-blocks.md` (wrapper ownership)
