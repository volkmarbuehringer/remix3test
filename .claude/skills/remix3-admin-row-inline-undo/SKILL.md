---
name: remix3-admin-row-inline-undo
description: "Use when adding or fixing server-confirmed inline undo for destructive admin table row deletes (form[data-undo-delete], form[data-undo-restore], tr[data-undo-notice], AdminRowDeleteUndo) in Remix 3 — soft-delete the row immediately, render a one-shot restore form in the grid response, and preserve Undo/row/region focus across frame reloads"
metadata:
  origin: auto-extracted
---

# Server-Confirmed Inline Undo for Admin Table Row Deletes (Remix 3)

**Extracted:** 2026-12-25
**Context:** Remix 3 admin grids (`/admin/clients`, `/admin/lists`, `/admin/messages`, `/verwaltung/offering-configs`, `/verwaltung/offerings`, `/verwaltung/appointments`, UI gallery demo `/ui/demo/undo-row-remove.demo.tsx`) and the `/lists` sidebar list delete (div notice in the sticky sidebar, row link focus, non-admin owner scoping). The delete is confirmed by the server immediately as a soft delete; the redirect's grid/sidebar response renders a one-shot undo notice and restore form; a `clientEntry` only adds countdown and focus behavior.

## Problem

For frequent, reversible row deletes, an inline undo window is faster than a confirmation dialog. A **delayed client-side POST** is the wrong shape: navigating away before expiry cancels the pending delete, a frame swap destroys the local notice, and there is no server restore path.

The server-confirmed shape has different traps:

- The delete must be reversible server-side (tombstone), and restore must be idempotent for retries after a lost response.
- The notice and restore form should be server-rendered so Undo works without JavaScript; the grid response must consume one-shot undo state exactly once.
- A restore POST without `data-rmx-target` escapes the frame as a document navigation, so the client entry never sees it as a frame navigation and cannot restore focus.
- Focus must move to Undo after delete, back to the restored row's delete button after Undo (or failed delete), and to the grid region when the notice expires.
- Programmatic focus after a pointer click must not pause the countdown; keyboard focus should.

## Solution

### 1. Soft-delete + one-shot notice state

Add a nullable `deleted_at` tombstone and filter active rows everywhere (`isNull('deleted_at')` in grid reads, edit lookup, update/toggle, and seed counts):

```sql
ALTER TABLE clients ADD COLUMN IF NOT EXISTS deleted_at BIGINT;
```

On `DELETE /admin/clients/:id`, soft-delete inside the existing transaction and write the audit row; do not delay the request:

```ts
let existing = await db.findOne(clients, { where: and({ id }, isNull('deleted_at')) })
if (!existing) return flashMissing()

await db.transaction(async (tx) => {
  let removed = await tx.updateMany(
    clients,
    { deleted_at: Date.now() },
    { where: and({ id }, isNull('deleted_at')) },
  )
  if (removed.affectedRows === 0) return
  await logAdminActionStrict(tx, { /* destroy */ })
})

context.flashUntilRead.set(CLIENT_UNDO_KEY, { id, name: existing.name })
```

Read the mailbox only in the grid GET render path (`index`), validate it, and pass it as a prop:

```ts
let pendingUndo = parsePendingClientUndo(context.flashUntilRead.get(CLIENT_UNDO_KEY))
return renderClientsIndex(context, { pendingUndo })
```

Add `POST /admin/clients/:id/restore` plus a same-path GET twin (`restoreResolve`) for the frame route contract. Restore clears `deleted_at` and logs `restore` only if it changed state; an already-active row (retry after a lost response) is a no-op success, not a second audit entry.

### 2. Render the notice and restore form on the server

In the grid `<tbody>`, render a `tr[data-undo-notice]` with a real restore form. Keep the table wrapper when `rows.length === 0` and `pendingUndo` exists, otherwise the notice disappears with the last row. Mark a focusable grid wrapper `data-undo-focus-region` / `tabindex="-1"`.

```tsx
<tr data-undo-notice data-undo-id={String(pendingUndo.id)}
    data-undo-timeout={String(CLIENT_UNDO_WINDOW_MS)}>
  <td colSpan={columnCount}>
    <div>
      <span role="status">Kunde „{pendingUndo.name}“ entfernt.</span>
      <RestfulForm
        method="POST"
        action={routes.admin.clients.restore.href({ id: pendingUndo.id }) + rowActionSuffix}
        data-undo-restore={String(pendingUndo.id)}
        data-rmx-target={getSelfFrameTarget()}
      >
        <GridStateHiddenInputs state={gridState} />
        <button type="submit" data-undo-action="">Rückgängig</button>
      </RestfulForm>
    </div>
    <span aria-hidden="true" data-undo-progress="" />
  </td>
</tr>
```

`RestfulForm` adds the CSRF token; hidden grid-state fields keep sort/filter/offset on the redirect. The delete form only needs `data-undo-delete` (remove `data-confirm`).

### 3. Enhance server markup in one `clientEntry`

`AdminRowDeleteUndo` must not create or delay the notice. Sync existing `tr[data-undo-notice]` rows from the DOM:

- On initial hydration (queued task, no-op during SSR) and on `handle.frame` `reloadComplete`.
- Use a `MutationObserver` scoped to `[data-page-scroller] ?? document.body` for notice insertions/removals (also lets the gallery demo simulate the server swap). Filter mutations to nodes matching or containing `data-undo-notice`; disconnect on `handle.signal` abort.
- Own a per-notice state map keyed by the notice element: timer, WAAPI progress animation, `AbortController`, hover/focus flags. Clean up state without removing server-owned notices on disposal.

Track delete/restore intent with a document `rmx:navigation` listener (`NavigationEvent.element` is the initiating form):

```ts
if (form.matches('form[data-undo-delete]')) pendingDeleteId = rowIdForDeleteForm(form)
else if (form.matches('form[data-undo-restore]'))
  pendingRestoreId = form.getAttribute('data-undo-restore') ?? ''
```

Clear pending intent on `navigation.finished` rejection/aborted signal. Resolve focus only when the response renders (`reloadComplete` or a matching new notice via observer), never on an unrelated mutation before the response lands.

Focus rules:

- New notice matching `pendingDeleteId`, or initial page hydration with active element `body`: focus `[data-undo-action]` (`preventScroll`).
- Delete failed/row survives: focus that row's delete button.
- Restore succeeded (row with `data-row-id` exists): focus its delete submit.
- Notice expiry: if focus was inside the notice, focus the grid region before removing the notice locally (the server row is already soft-deleted).
- Hover pause ignores `pointerType === 'touch'`; keyboard focus pauses only when `keyboardFocus` was set by `keydown` (reset on `pointerdown`); pointer-generated focus does not pause. Leaving hover/focus restarts the full window.

Skip WAAPI progress animation under `prefersReducedMotion()`, and clear timers/animations/listeners on abort.

### 4. Route context menus through the real submit

Context menus must submit the row delete form immediately with its submitter; do not stage locally and do not open the confirm dialog:

```ts
let deleteForm = target.row.querySelector<HTMLFormElement>('form[data-delete-form]')
if (deleteForm) {
  let submitter = deleteForm.querySelector<HTMLButtonElement>('button[type="submit"]')
  deleteForm.requestSubmit(submitter ?? undefined)
}
```

The grid response owns the notice, so the menu only initiates the same server-confirmed delete.

### 5. Test boundaries

**Server/controller:** soft-delete updates `deleted_at` immediately; redirect follow renders the notice and restore form once; a second grid GET has no notice; restore clears the tombstone, returns the row, logs one `restore`, and retrying restore is an idempotent success with one audit row; GET `restoreResolve` returns 200; soft-deleted rows are omitted from grid/update/toggle.

**Browser component test** with a synthetic frame `EventTarget` + `handle.signal`:

- Mount a server-rendered notice: focus moves to Undo, expiry removes the notice and focuses the grid region; hover/keyboard pause and restart; touch hover and programmatic pointer focus do not pause.
- Dispatch `rmx:navigation` for delete/restore forms, then `reloadComplete` or insert the response notice: focus lands on the right control; failed delete focuses the surviving row's delete button; disposal keeps the server notice connected but clears its timer.
- Verify `MutationObserver` notice swapping and multiple notices if supported.

**Real e2e (`/admin/clients`):**

- Wait for the hidden hydration marker (`state: 'attached'`), hover the row-actions trigger before clicking the floating delete button.
- After delete, assert the notice appears, the row is detached, DB `deleted_at` is non-null immediately, and focus is on `[data-undo-action]`.
- Click Undo: notice detaches, row returns, `deleted_at` becomes null, flash says `Kunde wiederhergestellt.`, focus returns to the row delete button.
- Delete again, move the mouse away (`page.mouse.move(5, 5)`) so the stationary pointer does not pause the notice, wait for notice detach at ~5s, assert the row remains soft-deleted, and focus is on the grid region.

### Pitfalls

- Missing `data-rmx-target` on the restore form turns Undo into a full document load; `rmx:navigation` never fires and focus restoration silently fails.
- Starting the countdown before the notice is inserted into the `notices` map makes `startCountdown` bail on its own map check; add the map entry before starting the timer.
- Reading `flashUntilRead` in a mutation response or stale resolver consumes the notice too early. Read it only in the grid GET; use a frame-specific key if the same row can render in multiple frames.
- Calling `restore` on an already-active row must be a no-op success for lost-response retries.
- Soft-deleted rows need a retention/purge policy in production; this app leaves that out for the demo-sized `clients`, `lists`, and verwaltung tables.
- When soft-deleting the `lists` table, filter `deleted_at IS NULL` everywhere list rows are read or mutated (`app/data/admin-lists.ts` and the user-facing `/lists` helpers in `app/data/lists.ts`, not just the admin grid) so a tombstone cannot reappear in other screens or API responses.
- Adding the `deleted_at BIGINT` column to a `table()` definition also requires adding `'deleted_at'` to that table's `afterRead` `decodeInt8Fields(...)` list. The repo `bigint()`/`bigintNullable()` helpers cast `TableRow` columns to `number | null`, but pg still returns an int8 string at runtime; omitting the field typechecks and leaks a string from typed reads and write-returning rows. `clients.afterRead` missed it after the 2026-12-25 client undo migration; regression: `app/data/schema.test.ts` §"decodes and validates the soft-delete tombstone on clients".
- Filter tombstones in **every** reader and writer, not just the grid: public booking/availability queries (`app/data/appointofferings.ts`), offering config upserts/week generation (`app/data/offering-configs.ts`), appointment tools/workflows/reports/PDF/users export, dashboard counts, message search/stats (`app/data/admin-messages.ts`, `app/actions/mastra/tools/support-tools.ts`), seed active counts (`app/data/seed.ts`), and the user-facing `/lists` helpers. A tombstoned offering must not remain bookable and a tombstoned appointment must not keep blocking a slot.
- Partial constraints: soft-deleting `appointoffering` / `appointments` requires rebuilding the GiST exclusion constraints with `WHERE deleted_at IS NULL`, otherwise a tombstone blocks recreating/rebooking the same slot. `offering_configs.resource_id` needs a partial unique index (`WHERE deleted_at IS NULL`) and `ON CONFLICT (resource_id) WHERE deleted_at IS NULL`. A restore that collides with a newly created/rebooked row must catch the unique/exclusion error and flash a message instead of 500ing.
- `rowIdForDeleteForm()` falls back to parsing the action path; keep it accepting every grid that mounts `AdminRowDeleteUndo` (`/admin/clients`, `/admin/lists`, `/admin/messages`, `/verwaltung/offering-configs`, `/verwaltung/offerings`, `/verwaltung/appointments`). The `/admin/messages` delete action includes a `/delete` suffix (`/admin/messages/:id/delete`); the fallback regex matches the id prefix, so keep the alternation id-capturing rather than anchoring the whole path.
- The `AdminRowDeleteUndo` entry can survive a DOM swap in the same document or be recreated on a full-document POST redirect. Focus moves are overwritten by the browser/frame commit cleanup if done synchronously; retry on the next tick after `reloadComplete` and after `load`/`requestAnimationFrame` for full-document redirects. For restored-row focus across a full-document reload, carry a one-shot server marker (`data-undo-restored-row`, read from `flashUntilRead` in the grid GET) and consume it after focusing.
- A live SSE `ConnectionIndicator` on the grid (for example `/verwaltung/appointments`) must ignore `invalidate` while an inline-undo notice is rendered or a delete/restore navigation is settling; otherwise the self-broadcast reload consumes the one-shot notice/flash and drops focus. `AdminRowDeleteUndo` marks the document with `data-undo-navigation` during those navigations.
- If the row has dependent records or cannot be restored safely, do not use inline undo as shown; keep the confirm dialog or a delayed-commit prototype with its navigation caveat.

## When to Use

- Adding inline Undo to a destructive row action that has a safe server restore path.
- Debugging an undo notice whose countdown fails to start, never expires after a click, or loses focus after a frame swap.
- Restore POST works but becomes a full page load or never returns focus to the restored row.
- Reviewing an older delayed-commit undo prototype: replace it with immediate soft-delete + restore when navigation must not cancel the destructive action.
