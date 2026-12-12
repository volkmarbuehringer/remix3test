# Forms and Sessions: Passwords, Flash, and Persistence

**Source:** `app/actions/auth/controller.tsx`, `app/actions/auth/pages.tsx`, `app/ui/password-toggle.*`, `@remix-run/session`; consolidated 2026-12-12 from `password-forms.md` and `session-persistence.md`.

## Password Forms

### What This Covers

Three password-specific concerns that standard form error handling doesn't cover:

1. **Cross-field validation** — `minLength(8)` checks one field; `password === confirmPassword` needs a post-parse check.
2. **Security leak via `defaultValue`** — preserving submitted values with `defaultValue` on a password input exposes the plaintext password in the HTML source, even though the browser masks it as dots.
3. **Password visibility toggle** — no built-in toggle; use the nonce'd inline-script pattern so early clicks are not lost to the `clientEntry` import gap.

For the general validation/error-rerender flow, see `form-error-handling-remix3`.

### Solution 1: Cross-field password confirmation

Validate individual fields with the schema, then compare after parse — both values are already validated individually:

```ts
let parsed = s.parseSafe(registerSchema, formData)
if (!parsed.success) {
  return context.render(<Page errors={issuesToFieldErrors(parsed.issues)} />, { status: 400 })
}
if (parsed.value.password !== parsed.value.confirmPassword) {
  return context.render(
    <Page error="Passwords do not match." errors={{ confirmPassword: 'Passwords do not match' }} />,
    { status: 400 },
  )
}
```

Reference: `app/actions/auth/controller.tsx:166` (`registerSchema`), `:198`/`:429` (mismatch checks).

### Solution 2: No `defaultValue` on password fields

When using `readFormFieldValues` + render-on-error, **exclude password fields** from both the form keys array and the input's `defaultValue`:

```ts
// Only non-sensitive fields — NEVER include password/confirmPassword
const FORM_KEYS = ['name', 'email'] as const
let formValues = readFormFieldValues(FORM_KEYS, formData)
```

```tsx
{/* Safe: name and email use defaultValue */}
<input name="name" defaultValue={formValues?.name ?? ''} />
<input name="email" defaultValue={formValues?.email ?? ''} />

{/* SECURITY: NO defaultValue on password fields */}
<input type="password" name="password" />
<input type="password" name="confirmPassword" />
```

### Solution 3: Password visibility toggle via `data-toggle-pw`

`PasswordToggle` in `app/ui/password-toggle.browser.tsx` renders a nonce'd `<script>` containing `PASSWORD_TOGGLE_SCRIPT` (`app/ui/password-toggle.script.ts`), so the listener is registered synchronously at parse time (no `import()` gap). See `remix3 § Server > Request-Handling Security` → `references/security-gotchas/security-checks.md`.

Server-render the button with `data-toggle-pw` pointing at the input's `name`; the script delegates at document level, so it survives frame swaps:

```tsx
<div mix={inputWrapperCss}>
  <input type="password" name="password" />
  <button type="button" data-toggle-pw="password" aria-label="Show password" mix={toggleButtonCss}>
    <Glyph name="eye" width={18} height={18} />
  </button>
</div>
```

Reference markup and styles: `app/actions/auth/pages.tsx:217-280` (`inputWrapperCss`, `inputHasToggleCss`, `toggleButtonCss`).

### Why the toggle is an inline script, not a `clientEntry`

- A `clientEntry` listener exists only after the async module import — clicks during hydration are lost.
- The shared script listens on `document`, so it serves every rendered form without a per-form mount.
- The markup + `data-toggle-pw` contract stays; only the registration mechanism changed.

The old "`clientEntry` must live in `app/assets/`" rationale is obsolete: this app's `remix.json` `assets.allowFiles` includes `app/ui/**` and other `app/ui/*.browser.tsx` entries ship from there.

## Session Persistence: Flash vs Set, and In-Place Mutation

**Source:** consolidated from `session-flash-routing` and `session-value-persistence`.
**Extracted:** 2026-10-09 … 2026-10-10
**Revalidated:** 2026-11-11 against preview release `v0.20261113.33720-main-5af14d52` / source `5af14d52` (`@remix-run/session` 1.0.1).
**Context:** Two sides of the same session API: one-shot post-action UI state that must self-clear (flash), and mutating a stored container that silently fails to persist (dirty tracking).

### One-shot UI state: `session.flash()`, not `session.set()`

When a user completes an action (e.g. booking an appointment) and you want to show a routing decision card ("Fertig" / "Noch einen Termin"), `session.set()` creates a hard gate:

```ts
// action handler
session.set('routingFlag', '1')  // persists across refreshes

// index handler
if (session.get('routingFlag')) → render routing card, hide textarea
```

Two bugs follow:

1. **Stuck state on refresh** — the flag persists, so the routing card shows again after refresh; the user cannot type or interact normally.
2. **Stuck state on missing display data** — if `session.set('bookingResult', msg)` is consumed but `session.set('routingFlag')` persists, the UI renders nothing: no routing card (no text), no textarea (flag blocks it).

Use `session.flash()` for any UI state that should render once and disappear on refresh:

```ts
// action handler
session.flash('postBookingDecision', '1')
session.set('bookingResult', 'Termin #42 wurde gebucht.')

// index handler — flash is consumed on read
let postBookingDecision = session.get('postBookingDecision')  // '1' once, then null
let bookingResult = session.get('bookingResult')
if (bookingResult) session.unset('bookingResult')
```

The routing card renders only on the first GET after the POST. On refresh the flash is gone and the normal UI returns. Frame fragments render only the top-level `Layout` — see `remix3 § UI > Frames` (`references/remix3-frame-cliententry/session-flash-frames.md`).

### `set()` marks the session dirty; in-place mutation does not

`@remix-run/session`'s `Session` is backed by a `Map`, and `get(key)` returns the stored value by reference — mutating a stored object/array in place looks like it should save:

```ts
let sizes = session.get('pageSizes') as Record<string, number>
sizes[pageKey] = 25        // in-place mutation — NOT persisted
```

Session storage writes only when `session.dirty` is true. Both the fs and memory stores guard on it; `dirty` is set only inside `set()`, `unset()`, `regenerateId()`, and `flash()` (`src/lib/session.ts` getter at `:79`; `#dirty = true` in those methods). In-place mutation sets nothing.

Worse, the failure is order-dependent: if the same request also calls `session.set()` for another key, the whole map is serialized and the mutation is persisted too — so it looks intermittent.

Read-modify-write the container and call `set()` with a **fresh** object, or `unset()` to delete a key:

```ts
// store/overwrite one entry in a per-page map
let current = session.get('pageSizes')
let map = current && typeof current === 'object' ? { ...current } : {}
session.set('pageSizes', { ...map, [pageKey]: value })

// delete one entry (session has no deleteValue; set(key, null) also unsets)
let next = { ...readMap(session) }
delete next[pageKey]
session.set('pageSizes', next)
```

Verified against the installed `@remix-run/session` (both `src/lib/session-storage/fs.ts:144` and `src/lib/session-storage/memory.ts:47` guard on `session.dirty`).

### Shared rules

- Use `session.flash()` for one-shot UI state; use `session.set()`/`unset()` for values that must persist.
- After a frame PRG, `frameRedirects()` must run **outside** `session()` so the flash is persisted before the follow re-enters; the destination fragment must render the flash itself (`FlashBanner`).
- Saving a rebuilt flash needs `session.flash(key, value)`; `createSession(id, [values, flash])` treats the second element as **already consumed** and writes `{}`.
- `save()` returns the id for a dirty session, `null` for a clean one (no `Set-Cookie`), and `''` for a destroyed one; a wrapper must delegate those states unchanged.

## When to Use

- Password confirmation (cross-field), keeping passwords out of `defaultValue`, or a visibility toggle (`data-toggle-pw`) that must work before hydration.
- A one-shot card/banner after a POST survives a refresh, or a consumed display value plus a persisting flag leaves the page blank.
- A session value you mutated in place is `undefined`/stale on the next request, or you store a map/array/set in the session.
- Writing a `setX(session, key, value)` helper that mutates instead of calling `set()`.
- A flash message disappears in a frame fragment or a test reads an empty session.

## Related

- `references/remix3-frame-cliententry/session-flash-frames.md` — flash rendering and announcement inside frames.
- `form-error-handling-remix3/validation-and-schema.md` — the general 400 re-render flow for password and other forms.
