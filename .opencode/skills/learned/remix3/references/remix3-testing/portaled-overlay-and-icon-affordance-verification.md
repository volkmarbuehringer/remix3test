# Portaled Overlay and Icon Affordance Verification

**Extracted:** 2026-12-08
**Context:** Adopting `@remix-run/ui/tooltip` for the header and chatlog pane. Asserting `data-open` alone passed while the body-portaled popup could still paint behind the sticky header; the tooltip is visual-only, so the trigger needs an accessible name; and an icon-only audit is the cheapest guard against future unlabeled controls.

## Problem

- A portaled popup is `position: fixed` in `<body>` with `z-index: calc(var(--rmx-layer-base, 0) + var(--rmx-layer-order, 0))`. A browser test that only checks `data-open` cannot tell whether it paints above the sticky header, is clipped by an ancestor, or falls outside the viewport.
- Tooltip popups are deliberately visual-only: no `role`, no `aria-describedby` link. `title` is not a substitute for an accessible name, and a `title`-only trigger gives keyboard/touch users nothing.
- A responsive wrapper can be `display: none` at the browser-test viewport, so `element.focus()` silently fails and the tooltip never opens. Programmatic focus also does not always match `:focus-visible`, especially on anchors.

## Solution

### 1. Open through focus, then assert paint order and viewport bounds

```ts
await page.locator('#theme-toggle[data-theme-toggle-ready]').waitFor({ timeout: 15_000 })
await page.locator('#theme-toggle').focus()
await page
  .locator('[data-app-tooltip]', { hasText: 'Design umschalten' })
  .first()
  .waitFor({ state: 'visible', timeout: 5_000 })

let geometry = await page.evaluate(() => {
  let popup = document.querySelector('[data-app-tooltip][data-open]') as HTMLElement
  let rect = popup.getBoundingClientRect()
  let hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
  let header = document.querySelector('header')
  return {
    rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
    viewport: { width: innerWidth, height: innerHeight },
    topmost: hit instanceof Node && (hit === popup || popup.contains(hit)),
    popupZ: getComputedStyle(popup).zIndex,
    headerZ: header ? getComputedStyle(header).zIndex : 'none',
  }
})

assert.ok(geometry.rect.left >= 0 && geometry.rect.top >= 0)
assert.ok(
  geometry.rect.right <= geometry.viewport.width &&
    geometry.rect.bottom <= geometry.viewport.height,
)
assert.equal(
  geometry.topmost,
  true,
  `popup center must be topmost (popup z=${geometry.popupZ}, header z=${geometry.headerZ})`,
)
```

- Focus only after the client entry hydrates (see the readiness-marker trap below). The popup mounts
  lazily on first open, so waiting for `[data-app-tooltip]` before the first focus/hover hangs.
- The center may hit a child; accept `hit === popup || popup.contains(hit)`.
- `elementFromPoint()` is the paint-order assertion. The computed z-index values make the failure actionable.

### 2. Assert theme tokens, not a fixed palette

```ts
let colors = await page.evaluate(() => {
  let popup = document.querySelector('[data-app-tooltip][data-open]') as HTMLElement
  let read = () => {
    let style = getComputedStyle(popup)
    return `${style.backgroundColor}|${style.color}|${style.borderColor}`
  }
  document.documentElement.setAttribute('data-theme', 'light')
  let light = read()
  document.documentElement.setAttribute('data-theme', 'dark')
  return { light, dark: read() }
})
assert.notEqual(colors.light, colors.dark, 'surface must follow theme tokens')
```

This catches a fixed light-only surface that looks fine in the default theme.

### 3. Audit icon-only controls for accessible names

```ts
let unnamed = await page.evaluate(() => {
  let selector = 'a[href], button, [role="button"], [role="menuitem"]'
  return [...document.querySelectorAll(selector)]
    .filter((element): element is HTMLElement => element instanceof HTMLElement)
    .filter((element) => {
      if (element.closest('[hidden], [inert], [aria-hidden="true"]')) return false
      if (element.getClientRects().length === 0) return false
      if (element.getAttribute('aria-label')?.trim()) return false
      if (element.getAttribute('aria-labelledby')?.trim()) return false
      return !element.textContent?.replace(/\s+/g, ' ').trim()
    })
    .map((element) => ({ tag: element.tagName.toLowerCase(), html: element.outerHTML.slice(0, 220) }))
})
assert.deepEqual(unnamed, [])
```

- Run it on representative pages (home, admin chatlog, settings) after a real navigation; SSR markup is enough.
- The audit intentionally ignores `title`: it is a hover fallback, not an accessible name.
- Skip hidden/inert/zero-layout controls, or the closed mobile drawer produces false positives.

### 4. Adoption contract that makes the tests meaningful

- `tooltip.trigger()` hydrates only inside a `clientEntry`; server-rendered page markup gets `data-state` but no behavior. Wrap the control in a client entry (or add one) before expecting hover/focus.
- Keep `aria-label` on the trigger matching the tooltip text, and remove `title` to avoid a double tooltip.
- A shared wrapper (`app/ui/theme/tooltip.tsx`) owns `Portal`, surface/arrow tokens, and placement; `tooltip.trigger()` stays at the call site.
- `tooltip.GroupContext` makes adjacent triggers (settings/logout) open immediately once warm.
- Per-row server icons (chatlog list actions, appointment row actions) keep native `title`; one client entry per row is not worth the hydration cost. Record the exception.

### Hidden-wrapper and focus-visible traps

- If a responsive wrapper is `display: none` at the test viewport, `focus()` targets a non-rendered element; check `getClientRects().length`. Run the e2e at a viewport where it is visible, or set the wrapper’s inline `display` only in a browser test.
- In browser tests, `focus({ focusVisible: true })` works for anchors in Chromium/Firefox; in e2e prefer real keyboard modality. A plain `anchor.focus()` may not match `:focus-visible` and will not open the tooltip.
- The shared wrapper mounts its popup lazily on first open. In browser tests, focus/hover first, then
  wait for `[data-app-tooltip]`; in e2e, wait for the client entry’s hydration marker
  (e.g. `[data-theme-toggle-ready]`) before focusing.
- The popup keeps `data-open` until its finite exit transition finishes. After Escape, wait for the
  attribute to disappear (`t.waitFor(() => !popup.hasAttribute('data-open'))`); a zero-delay timer
  assertion fails once the surface animates.
- Warm group swaps set `[data-instant]` on the next popup. Open one trigger by focus, then dispatch
  `pointerenter` on a sibling and assert the newly open popup’s text plus `data-instant`.
  Focus-to-focus is not instant: `focusStart` bypasses the group’s warm check, while hover uses it.

## When to Use

- Adding or reviewing a portaled tooltip, popover, menu, or dialog; `data-open` is green but the surface is behind chrome or clipped.
- A browser/e2e test asserts state but not geometry, paint order, or theme.
- Auditing icon-only buttons/links, especially after removing `title`.
- Adopting a new `@remix-run/ui` overlay primitive.

## Related

- `references/remix3-rendering-ui/first-party-ui-blocks.md` — tooltip primitive, visual-only contract, and app adoption.
- `references/remix3-client-entries/shell-overlay-portal.md` — shell stacking contract and portal destinations.
- `references/remix3-testing/input-modality-and-hover-testing.md` — real pointer vs `:focus-visible`, and `elementFromPoint()` for hover geometry.
- `references/remix3-testing/cliententry-browser-tests.md` — rendering client entries in browser tests.
- `references/remix3-testing/e2e-boundary-audit.md` — deciding browser vs e2e.
