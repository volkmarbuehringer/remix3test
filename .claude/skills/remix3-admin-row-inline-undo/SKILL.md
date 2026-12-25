---
name: remix3-admin-row-inline-undo
description: "Use when adding or debugging inline undo for destructive admin table row deletes (form[data-undo-delete], AdminRowDeleteUndo, expiry POST commit) in Remix 3 — stage the row, offer timed Undo with focus and keyboard handling, then submit the frame form"
metadata:
  origin: auto-extracted
---

# Inline Undo for Admin Table Row Deletes (Remix 3)

**Extracted:** 2026-12-25
**Context:** Remix 3 admin grids (`/admin/clients`, UI gallery demo `/ui/demo/undo-row-remove.demo.tsx`) using a `clientEntry` to stage reversible row-delete forms before the frame POST fires. Adapted from the record-store cart undo pattern.

## Problem

Admin grids normally wrap destructive row actions in a confirmation dialog followed by an immediate frame POST. For frequent, reversible row deletes, an inline undo window is faster: hide the row immediately, offer **Rückgängig** for a few seconds, and only submit the existing form when the window expires.

The tricky parts are not the timer itself:

- Hiding a row loses focus if the action button was focused; focus must move to Undo and return to the delete button on restore.
- Hovering or keyboard-focusing the notice should pause/reset the countdown, but programmatic focus moved after a **mouse** click must not pause it, or the delete never commits.
- A repurposed context-menu delete must go through the same submit interception with the row submitter intact.
- `[hidden]` / `display: none` can be overridden by table/card CSS; stale timers and WAAPI progress animations must be cleaned up on disposal.
- Navigation during the delayed window cancels a delayed POST; document this caveat or use commit-immediately + server restore for stronger semantics.

## Solution

### 1. Mark the delete form and mount one page-level entry

In the server-rendered grid row, opt the delete form into undo instead of confirmation:

```tsx
<RestfulForm
  method="DELETE"
  action={routes.admin.clients.destroy.href({ id: row.id }) + rowActionSuffix}
  data-delete-form={row.id}
  data-undo-delete
  data-undo-message={`Kunde „${row.name}“ entfernt.`}
  data-rmx-target={getSelfFrameTarget()}
>
  <GridStateHiddenInputs state={gridState} />
  <button type="submit" aria-label="Löschen" title="Löschen">…</button>
</RestfulForm>
```

Render one `<AdminRowDeleteUndo />` client entry in the grid page. Remove `data-confirm`; otherwise `ConfirmDelete` intercepts the click before the submit event reaches the undo entry.

### 2. Intercept submit in capture phase and bypass only during commit

```ts
document.addEventListener(
  'submit',
  (event) => {
    let form = event.target
    if (!(form instanceof HTMLFormElement) || !form.matches('form[data-undo-delete]')) return
    if (form.getAttribute('data-undo-committing') === 'true') return
    if (event.defaultPrevented) return
    stage(form, event.submitter)
  },
  { capture: true, signal: handle.signal },
)

// On expiry:
form.setAttribute('data-undo-committing', 'true')
try {
  form.requestSubmit(submitter && submitter.isConnected ? submitter : undefined)
} finally {
  form.removeAttribute('data-undo-committing')
}
```

The attribute is only present during the synchronous `requestSubmit()` call. Pass the original submitter so the frame runtime and focus restore keep the right button.

### 3. Stage one row: hide it, insert a notice row, move focus

- Use `row.hidden = true` **and** `row.style.display = 'none'`; remember the previous display/hidden state for restore.
- Insert a `<tr data-undo-notice>` after the row with `<td colSpan={row.cells.length}>` containing a `role="status"` message, a `button[data-undo-action]`, and a progress bar.
- Move focus to Undo with `focus({ preventScroll: true })` whether the delete came from the row button, keyboard submit, or context menu.
- On Undo: remove the notice, restore the row display/hidden state, and focus the delete button.
- On disposal (`handle.signal` abort): clear the timer, cancel the progress animation, abort notice listeners, remove the notice, and restore the row.
- Stage only one row at a time: a second delete restores the first before staging the second.

### 4. Pause with hover or keyboard focus — not pointer-generated focus

Track input modality globally:

```ts
let keyboardFocus = false
document.addEventListener('keydown', () => { keyboardFocus = true }, { capture: true, signal })
document.addEventListener('pointerdown', () => { keyboardFocus = false }, { capture: true, signal })
```

On the notice:

- `pointerenter` → `hovered = true`, stop timer/animation.
- `pointerleave` → `hovered = false`; restart a full window unless `focused`.
- `focusin` → pause only if `keyboardFocus`; set `focused = true`.
- `focusout` → if `focused`, clear it and restart when `!hovered`.

Resuming starts a fresh full window. Skip the WAAPI progress animation under `prefersReducedMotion()`.

### 5. Route context-menu deletes through the same form submit

In a row context menu, do not call the confirm dialog; submit the row’s delete form with its button so `event.submitter` exists:

```ts
let deleteForm = target.row.querySelector<HTMLFormElement>('form[data-delete-form]')
if (!deleteForm) break
let submitter = deleteForm.querySelector<HTMLButtonElement>('button[type="submit"]')
deleteForm.requestSubmit(submitter ?? undefined)
```

The same document capture listener stages the undo notice.

### 6. Test at both boundaries

**Component browser test** (`render(<AdminRowDeleteUndo timeoutMs={60} />)` + fixture table):

- Count only submits with `!event.defaultPrevented` as commits; the form listener runs after the capture interception.
- Assert staging hides the row, inserts the notice, moves focus to Undo, and does not commit.
- Assert Undo restores row/focus and never commits.
- Assert expiry commits exactly once, and disposal cleans up without committing.
- Simulate hover with `pointerenter`/`pointerleave`; simulate keyboard focus with a document `keydown` then focus movement, and verify pointer focus does not pause.

**Real e2e** (`/admin/clients`):

- Wait for hidden hydration markers with `waitFor({ state: 'attached' })`, not default visible.
- Hover `[data-row-actions-trigger]` before clicking a floating row action; the floating cluster is hidden until the kebab or cluster is hovered.
- After clicking a row delete, move the mouse away (`page.mouse.move(5, 5)`) so the stationery pointer over the replacement notice does not pause the countdown.
- Assert DB state: row still exists while staged and after Undo; row gone after expiry.
- Assert the frame POST lands and the success flash (`[data-flash-banner]`) appears. Use a specific locator because success text can exist in both the flash banner and the persistent live region.
- Wait for a `data-*-ready` marker after entry setup to catch hydration races.

### Hydration gotcha

Every nested `clientEntry` symbol resolved by `import.meta.url + '#Name'` must be exported:

```ts
export const UndoRowDemo = clientEntry(import.meta.url + '#UndoRowDemo', …)
```

An unexported `const` still server-renders (so static checks look fine), but browser hydration imports the module and looks up `#UndoRowDemo` as an export; it silently never runs the entry. A `data-*-ready` marker checked in e2e exposes this immediately.

## When to Use

- Adding inline Undo to a destructive row action in a Remix 3 admin table.
- Debugging an undo notice whose countdown never expires after a mouse click (pointer-generated focus is pausing it).
- A context-menu delete skips the undo notice or opens the confirm dialog instead.
- A hidden hydration marker times out under Playwright (`waitFor({ state: 'attached' })` needed).
- A row delete in an e2e test never commits because the mouse remains over the replacement notice.
- Reviewing a delayed-POST undo prototype: remember navigating away before expiry cancels the pending delete; prefer immediate commit + a server restore endpoint if that is unacceptable.
