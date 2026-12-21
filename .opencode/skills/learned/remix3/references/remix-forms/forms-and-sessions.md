# Forms, Sessions, and Native SSE Decisions

**Consolidated:** 2026-12-17 from `forms-and-sessions.md`, `native-form-on-sse-decision.md`.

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
- `form-error-handling-remix3/forms-and-validation.md` — the general 400 re-render flow for password and other forms.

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
