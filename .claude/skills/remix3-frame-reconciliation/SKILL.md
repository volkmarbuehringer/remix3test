---
name: remix3-frame-reconciliation
description: "Use when a Remix 3 frame or top-frame reload replaces the page subtree, resets nested scroll or focus after a row action, an edit/create panel keeps the previous record's draft values or validation state, a frame reset/filter navigation leaves a reused input/select showing stale server data, or a fragment link/form reloads the whole document from a missing data-rmx-target — keep unkeyed sibling slots stable, key record-switching wrappers with data-rmx-key, mark in-place mutation forms data-rmx-reset-scroll/focus=\"manual\", sync reused controls from server state on reloadComplete, and target every in-fragment navigation control"
metadata:
  origin: auto-extracted
---

# Remix 3 Frame DOM Reconciliation Stability

**Extracted:** 2026-12-26
**Context:** Remix 3 frame fragments and admin grids (`app/ui/flash-fragment.tsx`, `app/ui/admin-*-page.tsx`, `app/actions/client/grid-page.tsx`, `app/utils/frame-target.ts`). Frame responses are diffed into the live DOM (`@remix-run/component` `src/runtime/diff-dom.ts`), not replaced wholesale.

## Problem

Frame responses reconcile into live DOM with four non-obvious rules that break scroll, focus, and form state:

1. **Unkeyed siblings match positionally.** `diffNodes`/`matchSiblingUnits` pairs unkeyed elements by tag/identity at the same cursor position. Inserting a new leading sibling shifts every later sibling: a frame response that gained a `FlashBanner` inserted a new first `<div>` and replaced the entire page subtree (including `[data-grid-scroll]`), resetting nested scroll to 0 even with `data-rmx-reset-scroll="manual"`.
2. **Live DOM and clientEntry state are preserved across frame reloads.** An uncontrolled input keeps its live `.value` (diff-dom's `shouldPreserveLiveAttribute`), and a reused clientEntry keeps setup state while receiving new props. Switching an open edit/create panel from record A to record B therefore preserves typed drafts, `aria-invalid`, and form-level validation state. `data-rmx-key` inside a clientEntry hydration boundary is not read for boundary matching — boundary key is only module URL + export name.
3. **The runtime resets scroll/focus by default.** An in-place row toggle/delete/restore form without `data-rmx-reset-scroll="manual"` and `data-rmx-reset-focus="manual"` loses nested scroll (`PageScrollReset` mirrors the runtime submitter→form lookup) and lets runtime focus cleanup fight custom focus restoration.
4. **Reused controls keep stale server values, and an untargeted control escapes the frame.** A frame response's new `defaultValue`/`selected` loses to the reused node's live value, so a clear/reset link (or Back/Forward/filter change) visually keeps the old filter/select/page-size even though the URL and grid changed. Separately, every same-section link/form rendered inside a fragment needs `data-rmx-target`; omitting it reloads the top frame (whole document), and calling server-only `getSelfFrameTarget()` inside a browser-renderable component emits the attribute during SSR but drops it on hydration.

## Solution

### 1. Always render a keyed leading slot for conditional siblings

Render the keyed wrapper even when empty so both sides of the frame diff have the same sibling at the same position:

```tsx
// app/ui/flash-fragment.tsx
const flashSlotStyle = css({ display: 'contents' })

return (
  <>
    <div data-flash-slot="" data-rmx-key="flash" mix={flashSlotStyle}>
      {isFrameResponse ? <FlashBanner compact /> : null}
    </div>
    {handle.props.children}
  </>
)
```

Pin both branches: a fragment with flash and a fragment without flash should contain `data-rmx-key="flash"`; an e2e that scrolls a grid, submits an in-place row delete (which sets a flash), and asserts `scrollTop > 0` catches both the slot regression and missing manual reset.

### 2. Put `data-rmx-key` on the server-rendered wrapper that changes record

Key each record-switching panel wrapper (edit id vs create/config/week/view) so the frame diff drops the old panel and re-hydrates a fresh entry:

```tsx
<div
  mix={table.stickyPanel}
  data-rmx-key={editRow ? `admin-user-edit-${editRow.id}` : 'admin-user-create'}
>
  {editRow ? <AdminUserEditForm ... /> : <AdminUserCreateForm ... />}
</div>
```

Do not put the key only on the root element produced inside a `clientEntry`; wrap the clientEntry boundary from server-rendered markup. Reproduce transfer with two users/clients: fill a dirty draft in record 1, click edit on record 2 (accepting the dirty-form dialog), and assert inputs show record 2's values and no `aria-invalid`.

### 3. Mark in-place mutation forms manual with one shared attrs object

```ts
// app/utils/frame-target.ts
export const inPlaceFrameFormAttrs = {
  'data-rmx-reset-scroll': 'manual',
  'data-rmx-reset-focus': 'manual',
} as const
```

Spread `{...inPlaceFrameFormAttrs}` onto row toggles/deletes, undo restore forms, bulk delete, and sidebar list copy/delete/restore. Keep GET filter/search forms on the default reset (new results should return to the top); a form-level attribute covers its submit buttons because `page-scroll-reset.browser.tsx` mirrors the runtime's submitter→form lookup.

### 4. Re-apply server state to reused controls on `reloadComplete`

Do not drop `data-rmx-target` from reset links to force a full document load — that tears down the frame/panel. Keep the frame target and make the client entry re-read the destination URL or server-emitted state after the swap:

```tsx
// FilterAutoSubmit: destination URL is the server's source of truth
handle.frame.addEventListener('reloadComplete', () => {
  let serverFilter =
    new URL(handle.frame.src, window.location.href).searchParams.get('filter') ?? ''
  if (input.value !== serverFilter) input.value = serverFilter
})
```

- For multi-control filter bars, emit server state on the form (`data-report1-state={JSON.stringify({...})}`) and re-apply it to the reused `<select>`/`<input>` nodes on `reloadComplete`.
- For page-size controls, emit `data-current-page-size`; re-apply it to the preset `<select>` and clear a stale custom `<input>` only when the server value changed (preserve typing across unrelated reloads).
- `FilterAutocomplete`/`AppointmentTitleAutocomplete` remain controlled via props; `data-rmx-key` remains the alternative when a whole panel should be replaced.
- **Test trap:** a browser unit test that manually replaces the input node with the server value masks this bug. Assert against a real e2e navigation: click the reset link, wait for the URL/input update, and verify the reused node's `.value` changed; visit `?filter=x` first so the link is present.

### 5. Target every same-section fragment control and add GET twins for mutation paths

- In server-only UI call `getSelfFrameTarget()` on links, forms, pagination, sort headers, clear/cancel links, upload forms, and page-size controls.
- For browser-renderable components (`AdminDashboardContent`, `VerwaltungDashboardContent`, `PageSizeControl`, `WebhookComposer`), pass `frameTarget?: string` from the controller instead of importing the server-only helper; otherwise SSR HTML has the attribute and hydration drops it.
- If a fragment form's action path becomes the frame `src`, add a same-path GET twin (`*Resolve`) and remove the route-contract exemption. Existing examples: `appointmentsNew.destroyResolve`, admin/verwaltung/notifications `pageSizeResolve`.
- Guard with a fragment probe: request wired pages with `X-Remix-Frame: true` + `X-Remix-Target` and assert every internal anchor/form carries the target; the deliberate exceptions are cross-section links and native logout.

## When to Use

- A frame reload replaces a whole page/list subtree or resets nested grid scroll to 0 after adding a conditional banner/notice at the top.
- Opening another record in an inline edit/create panel keeps the previous typed draft, validation errors, or clientEntry state.
- An in-place row toggle/delete/undo restore loses scroll position or focus after the frame response.
- Debugging a Remix 3 frame diff with `sameNode === false` for an element that logically did not change.
- Clicking “Zurücksetzen” or changing a filter/sort/page-size leaves an old value visible in a reused input/select even though the URL and server HTML changed.
- A fragment link/form reloads the entire document instead of its frame, or an `X-Remix-Target`-conditional attribute disappears after client hydration.
