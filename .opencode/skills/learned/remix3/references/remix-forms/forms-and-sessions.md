# Forms, Sessions, and Native SSE Decisions

**Consolidated:** 2026-12-17 from `forms-and-sessions.md`, `native-form-on-sse-decision.md`; 2026-12-23 absorbed `delete-confirmation.md`; 2026-12-27 absorbed `.claude/skills/remix3-admin-row-inline-undo`.

**Source:** `app/actions/auth/controller.tsx`, `app/actions/auth/pages.tsx`, `app/ui/password-toggle.*`, `@remix-run/session`; consolidated 2026-12-12 from `password-forms.md` and `session-persistence.md`.

## Password Forms

### What This Covers

Three password-specific concerns that standard form error handling doesn't cover:

1. **Cross-field validation** — `minLength(8)` checks one field; `password === confirmPassword` needs a post-parse check.
2. **Security leak via `defaultValue`** — preserving submitted values with `defaultValue` on a password input exposes the plaintext password in the HTML source, even though the browser masks it as dots.
3. **Password visibility toggle** — no built-in toggle; use the nonce'd inline-script pattern so early clicks are not lost to the `clientEntry` import gap.

For the general validation/error-rerender flow, see `remix-forms/forms-and-validation.md`.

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

### Destructive confirmation checkboxes restore submitted state (2026-12-26)

The delete-account checkbox in `app/actions/settings/controller.tsx` used
`defaultChecked={deleteError ? true : undefined}`, so a rejected
missing-confirmation POST came back with the destructive box already checked.
Pass whether `confirmDelete` was actually submitted (`formData.get('confirmDelete') === 'on'`)
through every error render instead, so a checked box survives a wrong-password /
rate-limit error and an unchecked box stays unchecked (`controller.test.ts`).

### Solution 3: Password visibility toggle via `data-toggle-pw`

`PasswordToggle` in `app/ui/password-toggle.browser.tsx` renders a nonce'd `<script>` containing `PASSWORD_TOGGLE_SCRIPT` (`app/ui/password-toggle.script.ts`), so the listener is registered synchronously at parse time (no `import()` gap). See `remix3 § Server > Request-Handling Security` → `references/security-gotchas/security-middleware.md`.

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

The "`clientEntry` must live in `app/assets/`" rationale is obsolete: this app's `remix.json` `assets.allowFiles` includes `app/ui/**` and other `app/ui/*.browser.tsx` entries ship from there.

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

The routing card renders only on the first GET after the POST. On refresh the flash is gone and the normal UI returns. Frame fragments render only the top-level `Layout` — see `remix3 § UI > Frames` (`references/remix3-frame-cliententry/frame-layout-and-testing.md`).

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

- `references/remix3-frame-cliententry/frame-layout-and-testing.md` — flash rendering and announcement inside frames.
- `remix-forms/forms-and-validation.md` — the general 400 re-render flow for password and other forms.

---

## Native Form on an SSE-Backed Decision Path

**Extracted:** 2026-10-15
**Context:** Remix 3 customer chat (`/chat`) with a Mastra agent that suspends on a
`requireApproval` tool. Approve/decline was JS-only: the stream `clientEntry` built
buttons and `fetch()`ed `/chat/approve` with `X-Sse-Request: 1`. Vendor guide 11
(`node_modules/remix/guides/11-forms-and-mutations.md`) requires the form to submit
before JS enhances it. The `ask_user` question gate (`/chat/answer`) was later
given the same treatment — see §5 — and the admin `/admin/support-agent` gates
follow in §6.

### Problem

The gate is discovered at runtime (SSE `suspension` event), so there is no
server-rendered form to submit; and even if there were, three things block it:

1. `GET /chat` renders only the resolved transcript, not the gate.
2. `/chat/approve` is an agent path; the old `skipCsrf()` returned a blanket 403
   for any non-GET without `X-Sse-Request: 1`, which a native form cannot set.
3. The action answers `text/event-stream`; a native submit would paint raw SSE.

### Solution

#### 1. Server-render the resolved gate as a form

`GET /chat` already resolves the durable pending gate (see `mastra-agent` →
`mastra-deltas/references/mastra-agent/gate-lifecycle.md`). When `gateType === 'tool_decision'`, render a
form instead of leaving the card to the stream:

```tsx
// app/ui/agent-chat/approval-form.tsx
<form id="chat-approval" class="chat-decision-form" method="post"
      action={routes.chat.approve.href()}>
  <input type="hidden" name="_csrf" value={csrfToken()} />
  <input type="hidden" name="runId" value={runId} />
  {toolCallId ? <input type="hidden" name="toolCallId" value={toolCallId} /> : null}
  <button type="submit" name="decision" value="approve" class="approve-btn"
          formaction={routes.chat.approve.href()}>Bestätigen</button>
  <button type="submit" name="decision" value="decline" class="decline-btn"
          formaction={routes.chat.decline.href()}>Ablehnen</button>
</form>
```

One `<form>` serves both decisions via per-button `formaction`. Remix/component
passes it through (`EXEC_URL_ATTR` at
`node_modules/.pnpm/@remix-run+component@*/…/runtime/vdom.ts:3442`, consumed by
`sanitizeUrlAttribute` at `:3968-3973`; #12435 folded `core/props.ts` into `vdom.ts`,
renaming the former `EXECUTABLE_URL_ATTRIBUTES`); the CSRF
token comes from `getCsrfToken(getContext())`, same as `app/ui/restful-form.tsx`.

#### 2. Let the token-bearing native form through skipCsrf()

In `app/middleware/skip-csrf.ts`, keep the fast path and fall back to the regular
check — never a blanket 403:

```ts
if (isAgentPath(context.url.pathname)) {
  if (context.request.method === 'GET') return next()
  if (context.request.headers.get(SSE_REQUEST_HEADER) === '1') return next()
  return csrfMiddleware(context, next) // synchronizer token + origin
}
```

A cross-site `<form>` still fails the token/origin check; `fetch()`/EventSource keep
using the header.

#### 3. Drain the SSE response, then redirect

The engine always answers with SSE. For a native request, drain it (running the
decision to completion or the next suspension), then `303` + flash. Detect the error
frame, not just the status:

```ts
async function completeNativeForm(context, run, message) {
  let failed = false
  try {
    let response = await run()
    failed = response.status !== 200 || (await response.text()).includes('event: agent-error')
  } catch { failed = true }
  context.session.flash(failed ? 'error' : 'success', failed ? message.error : message.success)
  return redirect(routes.chat.index.href(), 303)
}
```

Approving again is safe: the redirect's GET re-resolves the gate, so a re-suspension
renders the new form and a settled run renders no form.

#### 4. Enhance, don't duplicate

- The streamed card is the same form (`app/ui/agent-chat/cards.ts` builds it with DOM
  APIs); include `_csrf` from `<meta name="csrf-token">` (see `security-gotchas` →
  `references/security-gotchas/security-middleware.md`).
- Intercept `submit` (not click) on the chat area, `preventDefault()`, read the
  submitter's `value`, and reuse the existing SSE fetch:

```ts
chatArea.addEventListener('submit', (e) => {
  let form = e.target
  if (!(form instanceof HTMLFormElement) || form.id !== 'chat-approval') return
  e.preventDefault()
  let submitter = (e as SubmitEvent).submitter as HTMLButtonElement | null
  void handleApproval(submitter?.value === 'decline' ? 'decline' : 'approve', form)
}, { signal: lifecycleSignal })
```

- `showApproval()` must early-return when `#chat-approval` already exists, or
  `checkReconnect()` duplicates the server-rendered gate.
- `handleApproval` posts `new FormData(form)` over SSE and deletes `_csrf` (the
  header is the auth on that transport).

#### 5. The same form for `ask_user` question gates

The question gate is the same shape — one form instead of two buttons:

- `GET /chat` resolves `gateType === 'question'` and renders `ChatQuestionForm`
  (`app/ui/agent-chat/question-form.tsx`) with hidden `runId`, `toolCallId`,
  `threadId` and `selectionMode`, plus the named `answer` control(s): radios for
  `single_select`, checkboxes for `multi_select`, a text input when `options` is
  empty.
- A real form repeats the field name, so a multi-select posts one `answer` per
  checked box. The engine expects a single JSON array string for `multi_select`,
  so the controller reads `context.formData.getAll('answer')` and stringifies the
  list before calling it (the engine then parses the leading `[`). Normalizing in
  the controller fixes the SSE transport too, because the streamed card now posts
  the same repeated fields.
- Guard the normalizer against double-encoding: the SSE transport may send one
  `answer` field holding an already-encoded JSON array, while a native
  multi-select with one checked box is also a single field. `normalizeAnswerFields`
  wraps a lone multi-select value only when it does not start with `[`; a
  pre-encoded array passes through untouched. A blanket
  `JSON.stringify(getAll('answer'))` resumes with `["[\"a\",\"b\"]"]` — caught by
  `app/actions/support-agent/controller.test.ts` ("passes multi-select answer as a
  JSON array").
- The streamed card (`customerQuestionCard` in `app/ui/agent-chat/cards.ts`) is
  the same `<form id="chat-question" method="post" action="/chat/answer">`; the
  stream intercepts its `submit`, drops `_csrf`, and posts over SSE.
  `showQuestion` early-returns when `#chat-question` already exists so a
  reconnect does not duplicate the server form.
- Reuse `tryGetCsrfToken()` (`app/ui/csrf-token-input.tsx`) instead of a private
  copy; the token is only needed on the native transport.

#### 6. The support-agent gates (same pattern, one decision route)

The admin `/admin/support-agent` surface mirrors the customer treatment:

- `GET` renders `SupportApprovalForm` / `SupportQuestionForm`
  (`app/ui/agent-chat/support-approval-form.tsx`,
  `support-question-form.tsx`) when the durable gate row is
  `status = 'suspended'`. The support store has no `suspendedOnly` filter
  (unlike `chatGateStore`), so the index checks the status itself.
- The approval route is a single `tool-decision` action, not per-button
  `formaction`: both buttons share the form action and submit
  `decision=approve|decline`, and the controller validates that field.
- `toolDecision` and `answer` accept the native transport. A rate limit or an
  invalid decision flashes + `303`s instead of painting raw SSE (the SSE
  transport still gets its `agent-error` frame).
- The streamed cards (`supportApprovalCard` / `supportQuestionCard` in
  `cards.ts`) are the same forms. `support-agent-stream.tsx` intercepts
  `submit` on `#chat-messages` — the panel frame's `handleFrameFormSubmit`
  listener does not see the chat area — drops `_csrf`, and reuses the stream.
- Shared helpers live in `app/utils/agent-chat.ts`: `isSseRequest`,
  `completeNativeForm(context, run, message, timeoutMs?)` (renamed from
  `completeDecisionForm`; see §Scope), `createNativeTurnGuard()`, and
  `normalizeAnswerFields(formData)`.
- The admin shell's self-relay frame (`app/ui/frame-shell.tsx`) is
  **blocking by default**: a full-document GET awaits the self-relay frame
  response and inlines its content (no `fallback`, the vendor README's
  "without `fallback`" mode) so a JS-disabled browser sees the page.
  `FrameShell` takes a `blocking` prop that drops the fallback when true;
  `createSidebarLayout` defaults `blockingFrame = true` and threads a
  per-render override, and `lists-layout.tsx` passes `blocking` explicitly.
  The support-agent index relies on the blocking default, so its full-document
  GET inlines the frame content — including the native gate form — and a
  JS-disabled browser reaches it. Passing `blocking={false}` switches to a
  non-blocking frame whose resolved fragment arrives in a `<template>` behind
  `FrameFallback`. Keep any non-blocking opt-in scoped: a blocking frame must
  render HTML on every response (AGENTS.md frame invariant), so only make a
  self-relay page non-blocking when its no-JS fallback is acceptable. The
  non-blocking native form is still reachable over the no-JS *transport*
  (fragment renders it, a form-encoded POST without `X-Sse-Request` answers
  `303`, the follow-up GET renders the flash). `/chat` has no self-relay frame,
  so its gate was already JS-disabled reachable.

### Scope

Both the gates and the message composers are no-JS reachable (2026-10-31).
`/chat`, `/admin/support-agent`, and `/admin/agent-events` render
`<form method="POST" action="…">` plus `_csrf`; a native POST without
`X-Sse-Request` drains the turn and `303`s with a flash. The shared helper was
generalized and renamed `completeDecisionForm` → `completeNativeForm(context,
run, message, timeoutMs?)`: it races the drain against `AGENT_TIMEOUT_MS + 5s`
(a never-closing stream becomes the error flash), and each surface wraps it in
`createNativeTurnGuard()` so a double submit cannot start two turns. The gates
keep their existing behavior; any future native branch must preserve the
route's field names (`runId`/`toolCallId`, `selectionMode`/`answer`).

### Tests

- Server (`app/actions/chat/controller.test.ts`): native POST with `_csrf` → `303`
  + flash; without `_csrf` → `403`; `GET /chat` with a suspended gate renders the
  form (`id="chat-approval"`, `formaction`, `_csrf`).
- Browser (`app/assets/streams/streams.test.browser.tsx`): dispatch `submit` with a
  `SubmitEvent` submitter, assert the fetch URL, `X-Sse-Request`, and that `_csrf`
  was dropped.
- Question gate: native `POST /chat/answer` → `303` + flash, a `multi_select` body
  of repeated `answer` fields arrives as an array, and `GET /chat` renders
  `id="chat-question"` with `name="answer"`/`name="selectionMode"`.
- Support gates (`app/actions/support-agent/controller.test.ts`): the same native
  `303` + flash for `POST /tool-decision` and `POST /answer`, repeated `answer`
  fields become a JSON array, and `GET /admin/support-agent` (frame target
  `admin-content`) renders `id="support-agent-approval"` /
  `id="support-agent-question"`.
- Native message turns (`app/actions/chat/controller.test.ts`,
  `app/actions/support-agent/controller.test.ts`,
  `app/actions/agent-events/controller.test.ts`): a POST with `_csrf` and no
  `X-Sse-Request` drains and `303`s with a success flash.
  `app/utils/agent-chat-native-form.test.ts` covers the bounded drain
  (success / agent-error / non-200 / throw / never-closing stream) and the
  single-flight guard.
- E2E (`app/actions/support-agent/no-js-gate.test.e2e.ts`): drives **both**
  `/chat` and `/admin/support-agent` in a Playwright context with
  `javaScriptEnabled: false` — the server-rendered form is clicked, the POST
  answers `303`, and the flash renders after the redirect. The admin page needs
  the blocking-shell opt-in (above) for its form to reach the JS-disabled DOM.
  Regression guard: `app/actions/support-agent/controller.test.ts` asserts the
  full-document (no `X-Remix-Target`) admin GET inlines
  `#support-agent-approval` and does not ship "Inhalt wird geladen…". If you
  ever post a token by hand, use the rendered `_csrf` value: an earlier cut
  posted the token returned by `createAuthCookieWithCsrfForUser` and got a 403,
  while the rendered token reached the 303. (The server tests' `router.fetch`
  POSTs do accept the helper token, so the discrepancy is specific to the
  real-HTTP/Playwright request path; parse the rendered token rather than assume
  they match.)

### When to Use

- A JS-only streamed action endpoint must also accept a real HTML form.
- Adding an approval/confirmation decision to a surface whose gate arrives as a
  stream event.
- A no-JS approval should `303` back to the page instead of rendering raw SSE.
- A message composer (not just a gate) must submit without JS: action/method +
  `_csrf`, bounded drain, single-flight guard.

---

## Delete Confirmation via Event Delegation

### What This Covers

Adding a confirmation step to server-rendered delete forms. Read this when a delete form has no built-in confirmation, when `onclick`/`onsubmit` or the `on` mixin fails, or when a `submit` listener never fires under frame navigation. The current implementation is one shell-mounted `@remix-run/ui/dialog` (`dialog.Portal` + `dialog.SurfaceContext` + `dialog.surface()`), not a native `<dialog>`; the same capture-phase interception also backs the native `confirm()` fallback.

### Problem

Server-rendered delete forms (`<form method="POST">` with a DELETE override) have no built-in confirmation. You need to add one, but:

1. **`onclick`/`onsubmit` attributes** fail TypeScript — they're not valid props in Remix 3's JSX types
2. **`on` mixin** silently fails on server-rendered components (only works inside `clientEntry`)
3. **Per-component clientEntry** requires converting each form into a separate clientEntry component with its own props, action URL, and hidden inputs — lots of boilerplate
4. **`submit` event listeners** at the document level are unreliable in Remix 3 frame navigation — the Remix router intercepts the form submission before the native `submit` event fires, silently skipping the confirm dialog

**Root cause:** Remix 3's frame navigation (`data-rmx-target`) intercepts form submissions at the click/pointer level using its own event handling, which can preempt the native `submit` event. A `submit`-phase listener may never fire.

### Solution: capture-phase click interception

Use a **single shared `clientEntry`** with a **capture-phase `click` listener** that intercepts clicks on submit buttons inside `[data-confirm]` forms _before_ Remix's router intercepts them. Always `preventDefault()`/`stopPropagation()`, stash the pending form and submitter, and re-submit from the dialog's accept button.

```ts
interface PendingConfirm { message: string; onConfirm: () => void }

// inside the clientEntry setup:
let pending: PendingConfirm | null = null
document.addEventListener("click", (event) => {
  let btn = (event.target as HTMLElement).closest("button[type=submit]") as HTMLButtonElement | null
  if (!btn) return
  let form = btn.closest("form[data-confirm]") as HTMLFormElement | null
  if (!form) return
  event.preventDefault()
  event.stopPropagation()
  pending = {
    message: form.getAttribute("data-confirm") || "Wirklich löschen?",
    // requestSubmit dispatches a submit event, so the frame runtime still
    // performs the DELETE. form.submit() bypasses it (full-page navigation).
    onConfirm: () => form.requestSubmit(btn),
  }
  void handle.update()
}, { capture: true, signal: handle.signal })
```

Design invariants:

- **Capture phase** (`{ capture: true }`) — the listener fires before Remix's bubble-phase frame-navigation handler.
- **`requestSubmit(submitter)`, never `submit()`** — `submit()` skips the `submit` event and the frame runtime, turning the in-grid DELETE into a full page load.
- **Always intercept** — never let the first click through while a dialog is pending.
- **`data-confirm` on the `<form>`** — the attribute lives on the form element, not the button, so it survives button restructuring.
- **Single instance per document** — mount `<ConfirmDelete />` once in `app/ui/document.tsx` beside `ToastHost`. It survives frame swaps and serves every page; do not reintroduce per-page/grid mounts (15 were removed on 2026-11-26).
- **Vendor modal** — `dialog.Context` + `dialog.Portal`, `dialog.backdrop()`, `dialog.SurfaceContext` + `dialog.surface()` with `role="alertdialog"`. Vendor focus scope gives inert background/AT hiding, focus trap and scroll lock; `dialog.focusOnShow()` on the accept button restores focus on close.
- **Reload durability (since #12260 at source `0bf53f10`)** — the vendor dialog reapplies `inert`/`aria-hidden` after a named-frame reload strips them, holds the scroll lock in an adopted `@layer rmx` stylesheet (replacing `<html>` attributes cannot unlock the page), and restores the last focused control after client navigation resets focus to `body`. `app/ui/confirm-delete.test.browser.tsx` covers the lock/shield recovery; do not add app-level shielding or scroll-lock repair.
- **Exit lifecycle** — keep the pending content mounted until `onOpenChangeComplete(false)`; the surface keeps `data-open` through its finite CSS transition. Style with `[data-state="open"|"closed"]`, not `:popover-open`.
- **Test selectors** — the surface is portaled to `document.body`; query `document`, not `result.container`. Keep `data-confirm-ready` on the idle marker, `data-confirm-dialog` on the surface, and `data-confirm-overlay` on the backdrop.
- **Do not lose device Back** — vendor dialog does not implement `CloseWatcher`; keep native `<dialog>`/`showModal()` for the nav drawer and the lists help/target-picker dialogs.

Current implementation: `app/ui/confirm-delete.browser.tsx`, mounted once in `app/ui/document.tsx`; the bulk path lives in `app/actions/admin/public/admin-uploads-bulk-delete.tsx`. Tests: `app/ui/confirm-delete.test.browser.tsx`, `admin-uploads-bulk-actions.test.browser.tsx`, `uploads-bulk-delete.test.e2e.ts`.

##### Why not `onclick` / `on` / `submit`

| Approach                                          | Boilerplate                                                    | Reliability                                               | Scalability                      |
| ------------------------------------------------- | -------------------------------------------------------------- | --------------------------------------------------------- | -------------------------------- |
| Per-component clientEntry (`on` mixin)            | High — each form needs its own component with serialized props | Medium — works only if `on` fires before Remix intercepts | Low — N components for N forms   |
| `submit` event listener (bubble phase)            | Low — one listener                                             | Low — may not fire in frame navigation                    | High — one listener handles all  |
| **Capture-phase click delegation** (this pattern) | Low — one component + `data-confirm` attribute                 | High — fires before Remix intercepts                      | High — one component handles all |

##### Pitfall: multiple `<ConfirmDelete />` instances break confirmation

Rendering `<ConfirmDelete />` inside a loop (e.g. inside `.map()`) creates **N instances**, each registering its own `document`-level capture-phase click listener via `ref()`. Clicking any delete button fires **all N listeners** — the user sees N consecutive dialogs. Clicking OK on the first and Cancel on any subsequent one calls `preventDefault()` and blocks form submission.

```tsx
// ❌ WRONG — N instances, N listeners, N dialogs on one click
{
  items.map((item) => (
    <div key={item.id}>
      <form data-confirm="Löschen?">...</form>
      <ConfirmDelete />
    </div>
  ))
}

// ✅ CORRECT — one shell instance handles every page
// app/ui/document.tsx:
;<ConfirmDelete />
```

**Root cause:** `clientEntry`'s `ref()` callback runs once per rendered instance during hydration. Unlike React's synthetic event delegation (which deduplicates at the root), each `clientEntry` instance independently calls `document.addEventListener(...)`. Since all listeners share `capture: true` and the same selector logic, they all match the same click target and all fire.

**Test for this bug:** click a delete button and count the dialogs. If you see more than one, you have multiple `<ConfirmDelete />` instances on the page.

### Reusing the dialog from non-click triggers: `requestConfirm`

Context-menu deletes and bulk buttons never click a submit button, so the capture-phase listener cannot see them. Export a cancellation-aware event that any module can raise:

```ts
const CONFIRM_EVENT = "app:confirm-request"
export interface ConfirmRequestDetail { message: string; onConfirm: () => void }

export function requestConfirm(detail: ConfirmRequestDetail): boolean {
  if (typeof document === "undefined") return false
  let event = new CustomEvent<ConfirmRequestDetail>(CONFIRM_EVENT, { detail, cancelable: true })
  document.dispatchEvent(event)
  return event.defaultPrevented
}
```

`ConfirmDelete` listens for the event, calls `event.preventDefault()` and stores the detail. Callers fall back to native `confirm()` when no dialog is mounted, so headless/unit renders keep working (production pages get the shell host):

```ts
if (requestConfirm({ message, onConfirm: submit })) return
if (!confirm(message)) return
submit()
```

Test the imperative path by mounting `<ConfirmDelete />`, calling `requestConfirm(...)`, flushing with `result.act(() => undefined)`, then clicking `[data-confirm-accept]` or `[data-confirm-cancel]` and asserting the callback ran (or did not).

To test the **fallback** path headlessly, a fake `globalThis.document` must implement `dispatchEvent(event)`. Returning `true` and leaving `defaultPrevented` false is what a real `EventTarget` does with no listener mounted, so `requestConfirm` returns false and the caller reaches the stubbed `window.confirm`. A stub with only `getElementById`/`querySelector` throws `document.dispatchEvent is not a function` (seen in `app/ui/row-context-menu.test.ts`, where the styled-dialog commit added the `requestConfirm` call without updating the stub).

### Freezing the confirmed scope for bulk actions

A bulk delete confirms "N rows", but the browser builds the payload from the **live form** at submit time. The shared shell `ConfirmDelete` uses the vendor modal (`dialog.Context` default `modal`), so user focus and pointer interaction cannot reach the grid behind it (focus trapped, background inert/hidden from AT, Escape and outside clicks dismiss the topmost layer). The freeze still matters for programmatic changes (scripts, extensions, a buggy AT) and for the native-confirm fallback: re-reading the selection when accepted would delete rows the confirmation never named (observed on `/admin/uploads` before the modal/freeze fix: two confirmed, a third checked behind the dialog, POST carried all three).

Freeze the ids when the dialog is accepted and rewrite the outgoing payload instead of trusting the checkboxes. The reliable seam is the `formdata` event on the form:

```ts
let confirmedIds: number[] | null = null
form.addEventListener('formdata', (event) => {
  if (!confirmedIds) return
  event.formData.delete('ids')
  for (let id of confirmedIds) event.formData.append('ids', String(id))
})
// on accept:
confirmedIds = ids
form.requestSubmit(submit)
```

`formdata` gotchas, verified in Chromium + Firefox at the installed pin (2026-10-24):

- `formdata` fires **after** `requestSubmit()` returns, so removing/restoring checkbox `name` (or `checked`) around the call is racy: Chromium reads the form after the restore and submits the extra row (the same code passed in Firefox).
- Chromium fires `formdata` **more than once** for one frame-intercepted submission (first payload = the selection when the dialog opened, second = the live selection), so rewriting once and clearing the frozen ids on the first event is not enough — rewrite every event while the confirmed ids are set. The next confirmation replaces them.

**Third gotcha: never `requestSubmit()` from inside the `submit` listener.** On a real submission the form is already "firing submission events", so a re-entrant `requestSubmit()` is silently ignored by both Chromium and Firefox — the delete is prevented and never re-issued. (Chromium *does* re-enter for a manually dispatched synthetic event, so a naive browser test can pass there and fail in Firefox; the real engines agree.) Only the async styled-dialog path may cancel and re-submit from a promise continuation. For a synchronous fallback (`window.confirm()` accepted), set the frozen ids and let the original submit continue in the same pass:

```ts
if (confirm(message)) {
  confirmedIds = ids
  deselectIds(ids)
} else {
  event.preventDefault()
}
```

Verified 2026-10-26 at pin `8ae2f755`/`0b35d81` on a real submit click in Chromium and Firefox. Guard: `admin-uploads-bulk-actions.test.browser.tsx` asserts the accepted native path returns `true` from `dispatchEvent` and that the `formdata` rewrite still replaces a stray id.

`app/actions/admin/public/admin-uploads-bulk-delete.tsx` implements the styled-dialog path plus this native fallback. `uploads-bulk-delete.test.e2e.ts` ("deletes exactly the confirmed rows when the selection grows while the dialog is open") now asserts the grid is inert while the dialog is open, then mutates the checkbox programmatically and accepts, proving only the two confirmed rows are gone. `admin-uploads-bulk-actions.test.browser.tsx` mounts the real `ConfirmDelete` and covers both the dialog path and the fallback.

### Vendor dialog details (`ConfirmDelete`)

- Controlled open state: `dialog.Context open={open}` + `onOpenChange`; Escape,
  outside click and close requests route through `onOpenChange(false)`, while
  `onOpenChangeComplete(false)` clears the pending item after the exit
  transition. Keep the acceptance/cancel callbacks one-shot with a `decision`
  flag so a second dismissal cannot double-call `onCancel`.
- Keep the surface mounted while closing: set `open = false` but retain the
  pending content until `onOpenChangeComplete(false)`. The vendor surface keeps
  `data-open` through finite CSS transitions; `data-state` drives `opacity` /
  `transform`, with a `prefers-reduced-motion: reduce` opt-out.
- Render `dialog.Portal` + `dialog.backdrop()` + `dialog.SurfaceContext` +
  `dialog.surface()`. Use `role="alertdialog"`, and keep the app's stable
  `#confirm-delete-title` / `#confirm-delete-message` ids on the explicit
  `aria-labelledby` / `aria-describedby` attributes.
- `dialog.focusOnShow()` on the accept button starts focus there; the vendor
  modal restores focus to the previously focused element on close without the
  old `MutationObserver`/`showModal()` bookkeeping.
- `dialog.Portal` renders into `document.body` by default. Browser tests must
  query `document` for `[data-confirm-dialog]` / `[data-confirm-overlay]`, not
  `result.container`; `[data-confirm-ready]` is the idle marker and disappears
  while a request is pending. Use Escape/backdrop interaction rather than a
  native dialog `cancel` event.
- The vendor modal sets background inertness and locks scroll. E2E tests that
  need to change background state while it is open must do so programmatically
  (`page.evaluate(...)`), exactly as with the old native modal.
- **Keep native `<dialog>` where the platform top layer matters.** The nav
  drawer and the lists help/target-picker dialogs still use
  `showModal()`; the vendor dialog does not implement `CloseWatcher`, so
  migrating them would lose device Back dismissal.

## Server-Confirmed Inline Undo for Row Deletes

**Extracted:** 2026-12-25 (consolidated 2026-12-27 from `.claude/skills/remix3-admin-row-inline-undo`).
**Context:** Remix 3 admin grids (`/admin/clients`, `/admin/lists`, `/admin/messages`, `/verwaltung/offering-configs`, `/verwaltung/offerings`, `/verwaltung/appointments`, UI gallery demo `app/ui/undo-row-remove.demo.tsx`) and the `/lists` sidebar list delete (`app/actions/lists/public/lists-sidebar-undo.browser.tsx`). The delete is confirmed by the server immediately as a soft delete; the redirect's grid/sidebar response renders a one-shot undo notice and restore form; a `clientEntry` only adds countdown and focus behavior.

For frequent, reversible row deletes, an inline undo window is faster than a confirmation dialog. A **delayed client-side POST** is the wrong shape: navigating away before expiry cancels the pending delete, a frame swap destroys the local notice, and there is no server restore path. The server-confirmed shape has its own traps:

1. **Soft-delete plus one-shot notice.** Add a nullable `deleted_at BIGINT` tombstone and filter active rows everywhere (`isNull('deleted_at')` on grid reads, edit lookup, update/toggle, and seed counts). On `DELETE`, soft-delete inside the existing transaction and write the audit row (`logAdminActionStrict(tx, …)`); do not delay the request. Store the notice in `context.flashUntilRead.set(UNDO_KEY, { id, name })` (see `remix3-frame-cliententry/frame-layout-and-testing.md` for the addressed mailbox contract), read it **only** in the grid GET render path — reading it in a mutation response or stale resolver consumes the notice too early; use a frame-specific key if one row can render in multiple frames. Filter tombstones in every reader and writer, not just the grid: public booking/availability queries, offering config upserts/week generation, appointment tools/workflows/reports/PDF/users export, dashboard counts, message search/stats, seed active counts, and user-facing `/lists` helpers. A tombstoned offering must not stay bookable and a tombstoned appointment must not keep blocking a slot.
2. **Restore route and idempotency.** Add `POST /…/:id/restore` plus a same-path GET twin (`restoreResolve`) for the frame route contract. Restore clears `deleted_at` and logs `restore` only if it changed state; restoring an already-active row (retry after a lost response) is a no-op success, not a second audit entry. If a restore collides with a newly created/rebooked row, catch the unique/exclusion error and flash a message instead of 500ing.
3. **Partial constraints and BIGINT decoding.** Soft-deleting `appointoffering` / `appointments` requires rebuilding the GiST exclusion constraints with `WHERE deleted_at IS NULL`, otherwise a tombstone blocks recreating/rebooking the same slot. `offering_configs.resource_id` needs a partial unique index (`WHERE deleted_at IS NULL`) and `ON CONFLICT (resource_id) WHERE deleted_at IS NULL`. Adding `deleted_at BIGINT` to a `table()` definition also requires adding `'deleted_at'` to its `afterRead` `decodeInt8Fields(...)` list: pg returns an int8 string at runtime; omitting the field typechecks and leaks a string from typed reads and write-returning rows (`clients.afterRead` missed it; regression in `app/data/schema.test.ts` §"decodes and validates the soft-delete tombstone on clients").
4. **Server-rendered notice and restore form.** In the grid `<tbody>`, render a `tr[data-undo-notice]` with a real restore form (`RestfulForm`/`<form method="POST">` + CSRF + hidden grid-state inputs so sort/filter/offset survive the redirect), `data-undo-restore={id}`, `data-rmx-target={selfFrameTarget}`, and `data-rmx-reset-scroll/focus="manual"` (`inPlaceFrameFormAttrs`). Keep the table wrapper when `rows.length === 0` and a notice exists, otherwise the notice disappears with the last row. Mark a focusable grid wrapper `data-undo-focus-region` / `tabindex="-1"`; the delete form carries `data-undo-delete` (and no `data-confirm`). The restore form is native and works without JavaScript; the entry only enhances countdown/focus.
5. **`AdminRowDeleteUndo` enhancement.** The entry must not create or delay the notice. Sync existing `tr[data-undo-notice]` rows from the DOM on initial hydration (queued task) and `handle.frame` `reloadComplete`; scope a `MutationObserver` to `[data-page-scroller] ?? document.body` for notice insertions/removals (also lets the demo simulate the server swap), filter mutations to nodes matching/containing `data-undo-notice`, and disconnect on `handle.signal` abort. Own per-notice state keyed by the notice element (timer, WAAPI progress animation, `AbortController`, hover/focus flags); clean up state without removing server-owned notices on disposal. Track delete/restore intent with a document `rmx:navigation` listener (`NavigationEvent.element` is the initiating form; `rowIdForDeleteForm()` accepts every grid mounting `AdminRowDeleteUndo` and keeps an id-capturing alternation for `/admin/messages/:id/delete`). Clear pending intent on `navigation.finished` rejection/abort; resolve focus only when the response renders (`reloadComplete` or a matching new notice via observer), never on an unrelated mutation. New notice matching `pendingDeleteId` or initial hydration with activeElement `body` focuses `[data-undo-action]` (`preventScroll`); failed delete focuses the surviving row's delete button; restore success focuses the restored row's delete button; notice expiry focuses the grid region before removing the notice locally. Hover pause ignores `pointerType === 'touch'`; keyboard focus pauses only when `keyboardFocus` was set by `keydown` (reset on `pointerdown`); pointer-generated focus does not pause. Leaving hover/focus restarts the full window; skip WAAPI progress under `prefersReducedMotion()`, and clear timers/animations/listeners on abort.
6. **Context menus, SSE, and focus retries.** Context menus must submit the row delete form immediately with its submitter (`deleteForm.requestSubmit(submitter)`), not stage locally or open the confirm dialog. A live SSE `ConnectionIndicator` on the grid (e.g. `/verwaltung/appointments`) must ignore `invalidate` while a `[data-undo-notice]` is rendered or `data-undo-navigation` is set (the delete/restore entry sets it during the settling navigation), otherwise the self-broadcast reload consumes the one-shot notice/flash and drops focus. `AdminRowDeleteUndo` can survive a DOM swap in the same document or be recreated on a full-document POST redirect; sync focus moves are overwritten by frame/full-document commit cleanup, so retry on the next tick after `reloadComplete` and after `load`/`requestAnimationFrame` for full-document redirects. For restored-row focus across a full reload, carry a one-shot server marker (`data-undo-restored-row`, read from `flashUntilRead` in the grid GET) and consume it after focusing.
7. **Boundaries and tests.** Server/controller tests: soft-delete updates `deleted_at` immediately; redirect follow renders the notice/restore form once; a second grid GET has no notice; restore clears the tombstone, returns the row, logs one `restore`, retrying is idempotent with one audit row; GET `restoreResolve` returns 200; soft-deleted rows are omitted from grid/update/toggle. Browser component test with a synthetic frame `EventTarget` + `handle.signal`: mount a server-rendered notice (focus, expiry, hover/keyboard pause, touch/programmatic pointer); dispatch `rmx:navigation` for delete/restore then `reloadComplete`/new notice (focus target, failed delete, disposal keeping the server notice connected but clearing timers); verify observer notice swapping and multiple notices if supported. Real e2e: wait for hydration, hover the row-actions trigger before the floating delete button, assert notice/row detachment/DB tombstone/focus on `[data-undo-action]`, click Undo (row returns, `deleted_at` null, flash + focus back to delete button), delete again and move the mouse away so expiry lands at ~5s (row stays tombstoned, focus on grid region). Do not use inline undo when dependent records make restore unsafe; for production retention/purge policy is out of scope here.
8. **Pitfalls:** a missing `data-rmx-target` on restore turns Undo into a full document load and `rmx:navigation` never fires; reading `flashUntilRead` before the notice is in the map makes `startCountdown` bail; consuming the notice in a mutation response/resolver drops it; restoring an active row must be a no-op success; tombstones must be filtered in every reader/writer; partial constraints need `WHERE deleted_at IS NULL`; the grid's live SSE invalidate must be suppressed during the notice/settling navigation; never synchronously fight frame/full-document focus cleanup.
