# Agent Routing: Navigate, Prefill, and Form Controllers

**Consolidated:** 2026-12-17 from `navigate-and-prefill.md`, `agent-form-controllers.md`, `support-panel-form-targets.md`.

## What This Covers

Driving Remix 3 Frame navigation from agent SSE events and prefilling the destination form. Read this when an agent must "show me the lists", when a navigated-to form renders blank, or when building the client store/header prefill path.

- The `navigate` tool and its path validation
- Translating a `tool-result` chunk into a `navigate` SSE event
- The client handler: frame reload + `history.pushState`
- The five-hop prefill flow and its UTF-8/key-matching traps

For agent-aware form submission, see `agent-routing.md`.

## Agent-Driven Frame Navigation

Agents in Remix 3 web apps are confined to chat-bubble output. When the user asks "show me the lists", the agent can only respond with text — it cannot navigate the user to the actual `/lists` route with its full grid UI.

Give the agent a `navigate` tool that returns route data. The server-side SSE forwarder translates `tool-result` chunks into a `navigate` SSE event. The clientEntry navigates the Frame AND updates the URL bar via `history.pushState`.

#### 1. Navigate tool (server)

```typescript
export const routeNavigate = createTool({
  id: 'navigate',
  description: 'Navigate the user to a page in the app.',
  inputSchema: z.object({
    path: z.string().describe('Route path, e.g. /lists'),
    query: z.record(z.string(), z.string()).optional().describe('Query params'),
    data: z.record(z.string(), z.string()).optional()
      .describe('Form field values to prefill, e.g. { name: "Meeting Room A" }'),
  }),
  execute: async ({ path, query }) => {
    if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//')) {
      return { type: 'error', error: 'path must be a relative route starting with /' }
    }
    if (/[:]/.test(path.includes('?') ? path.slice(0, path.indexOf('?')) : path)) {
      return { type: 'error', error: 'path must not contain a URL scheme' }
    }
    let params = new URLSearchParams(query)
    let qs = params.toString()
    let separator = path.includes('?') ? '&' : '?'
    return { type: 'route', path: qs ? `${path}${separator}${qs}` : path }
  },
})
```

#### 2. SSE controller: emit `navigate` event

```typescript
function filterAndForward(chunk, controller, runId) {
  // ...
  if (type === 'tool-result') {
    let result = p?.result as Record<string, unknown> | undefined
    if (result?.type === 'route' && typeof result.path === 'string') {
      let prefill = result.data as Record<string, string> | undefined
      fwd('navigate', {
        href: result.path,
        target: getTarget(result.path),
        history: 'push',
        ...(prefill ? { prefill } : {}),
      })
    }
  }
}
```

#### 3. Client: catch `navigate` event, reload frame, sync URL

```typescript
function handleNavigate(data: { href: string; target?: string; history?: string; prefill?: Record<string, string> }) {
  let { href, target, history: historyMode, prefill } = data

  if (typeof href !== 'string' || !href.startsWith('/') || href.startsWith('//')) return

  if (prefill) {
    agentPrefillMap.set(href, prefill)
  }

  let frame = target ? handle.frames.get(target) : handle.frame
  if (frame) {
    frame.src = href
    frame.reload().catch(() => {})
    if (!historyMode || historyMode !== 'skip') {
      if (historyMode === 'replace') {
        window.history.replaceState({}, '', href)
      } else {
        window.history.pushState({}, '', href)
      }
    }
  }
}
```

#### 4. Frame in the page

```tsx
<Frame name="lists-content" src="/some-initial-route" fallback={<div>Loading...</div>} />
```

The `name` prop must match what the client uses in `handle.frames.get()`.

## Form Prefill via SSE navigate

When an agent navigates a user to a form page, the form renders with blank fields and the user must re-type information they already told the agent.

### Five-hop data flow

```
Agent tool return     →  SSE navigate event    →  client store
  { type: 'route',       navigate { href,         agentPrefillMap
    path, data }           prefill }

  client store          →  Frame GET header     →  controller reads
  agentPrefillMap          X-Agent-Prefill:         readAgentPrefill()
  .get(urlKey)             <base64 JSON>            → formValues
```

#### 1. Shared client store

```typescript
// app/ui/agent-prefill-store.browser.ts
export const agentPrefillMap = new Map<string, Record<string, string>>()
```

#### 2. `resolveFrameResponse` injects header (UTF-8 safe)

In `app/assets/frame-response.browser.tsx` (called from `entry.tsx`'s `resolveFrame`):

```typescript
let prefillKey = url.pathname + url.search
let prefill = agentPrefillMap.get(prefillKey)
if (prefill) {
  let encoded = new TextEncoder().encode(JSON.stringify(prefill))
  let binary = String.fromCharCode(...new Uint8Array(encoded))
  headers.set('X-Agent-Prefill', btoa(binary))
}

let response = await fetch(url, { headers, signal })

if (prefill && response.ok) {
  agentPrefillMap.delete(prefillKey)
}
```

#### 3. Server reads header

```typescript
// app/utils/agent-prefill.ts
export function readAgentPrefill(request: Request): Record<string, string> | undefined {
  let raw = request.headers.get('X-Agent-Prefill')
  if (!raw) return undefined
  try {
    let json = Buffer.from(raw, 'base64').toString('utf-8')
    let parsed = JSON.parse(json)
    if (
      typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) &&
      Object.values(parsed).every((v) => typeof v === 'string')
    ) {
      return parsed as Record<string, string>
    }
  } catch { /* ignore */ }
  return undefined
}
```

#### 4. Controller merges prefill into formValues

```typescript
async index(context) {
  let prefill = readAgentPrefill(context.request)
  let overrides = prefill ? { formValues: prefill } : undefined
  let data = await loadPageData(context, overrides)
  return renderPage(context, data)
}
```

#### 5. Agent instructions

```
- If the user provided a value that maps to a form field, pass it as data:
  navigate({ path: "...", query: {...}, data: { name: "Meeting Room A" } }).
  Only prefill values you are confident about — do not guess.
```

### Key traps

- **Key matching:** `handleNavigate` stores relative path. `resolveFrameResponse` receives full URL. Use `url.pathname + url.search`.
- **UTF-8 base64:** Use `TextEncoder` + `btoa` on client, `Buffer.from` on server. `btoa`/`atob` throws on non-Latin-1 characters.
- **Don't delete before fetch:** Delete from Map only after `response.ok`.
- **Import chain:** Keep `agentPrefillMap` in a separate module — `app/assets/entry.tsx` references `document` and can't be imported server-side.

---

## Agent-Aware Form Controllers

### What This Covers

Letting existing HTML form controllers participate in agent-driven workflows. Read this when adding an `X-Agent-Thread` JSON branch, intercepting a frame form submit, chaining multiple forms, or securing the agent endpoints.

- Controller agent branch + validation deduplication
- Client frame-form intercept
- Multi-form chaining and reload-race pitfalls
- CSRF bypass, rate limiting, path validation

For the navigate/prefill side, see `agent-routing.md`.

### Problem

Standard HTML form controllers return HTML (re-render with errors or redirect). A Mastra agent that navigates a user to a form has no visibility into what was submitted or whether it succeeded.

### Solution

Add an agent-aware branch to the controller that detects an `X-Agent-Thread` header and returns JSON instead of HTML.

```
Agent → navigate → ask_user (suspends stream)
  → User fills form → clicks submit
  → Client intercept: POST + X-Agent-Thread header
  → Controller: validate (same Zod schema) → return JSON
  → Client: if JSON → POST /agent/answer { runId, answer, toolCallId }
  → Agent resumes with form data → reports result
```

##### Controller Agent Branch

```typescript
let threadId = context.request.headers.get('X-Agent-Thread')
if (threadId) {
  if (!result.success) {
    return context.json({ status: 'validation_error', issues: result.issues, threadId }, { status: 400 })
  }
  let row = await db.create(resources, { ... }, { returnRow: true })
  return context.json({
    status: 'created',
    data: { id: row.id, name, description },
    threadId,
  })
}
// Existing HTML path below — untouched
```

##### Validation Deduplication

When both branches run the same validation logic, extract a shared function:

```typescript
async function validateCreate(db, schema, formData) {
  let result = s.parseSafe(schema, formData)
  if (!result.success) {
    return { ok: false, status: 400, formValues, fieldErrors, issues: result.issues }
  }
  if (!resource) return { ok: false, status: 404, formValues, formError: 'Not found' }
  return { ok: true, parsed, resourceId, rules }
}
```

##### Client Frame Form Intercept

```typescript
async function handleFrameFormSubmit(e: Event) {
  if (!pendingQuestion || !currentThreadId) return
  let form = (e.target as HTMLElement).closest('form')
  if (!form || form.id === 'support-agent-form') return
  e.preventDefault()

  let headers: Record<string, string> = { 'X-Agent-Thread': currentThreadId }
  let res = await fetch(form.action, { method: 'POST', headers, body: new FormData(form) })
  let ct = res.headers.get('content-type') || ''

  if (ct.includes('json')) {
    let data = await res.json()
    let body = new FormData()
    body.set('runId', currentRunId || '')
    body.set('answer', JSON.stringify(data))
    body.set('selectionMode', 'single_select')
    if (pendingQuestion?.toolCallId) body.set('toolCallId', pendingQuestion.toolCallId)
    startStream('/admin/support-agent/answer', { method: 'POST', body })
    return
  }
  // HTML fallback: reload frame
  frame.reload()
}
```

##### Multi-Form Chaining

Agent continues after first form's JSON response, navigates to the second form with prefill:

```
Step 7: Navigate to second form with prefill: navigate({ path: "/config", data: { resource_id: String(data.id) } })
Step 8: ask_user "Please configure and submit."
```

##### Pitfalls

**Frame reload after JSON response races with agent's next navigate:**

```typescript
// ❌ BAD — this reload races with the agent's subsequent SSE navigate
if (data.status === 'created') {
  frame.src = new URL(form.action, location.origin).pathname
  frame.reload().catch(() => {})
}

// ✅ GOOD — remove it entirely; the agent will navigate where needed
startStream('/admin/support-agent/answer', { method: 'POST', body })
return
```

**Frame stays on submitted form when agent completes without navigating:**

```typescript
let didNavigate = false // reset on 'start' event

// in 'navigate' handler:
didNavigate = true

// in 'complete' handler:
if (!didNavigate) {
  let theFrame = handle.frames.get(activeFrame)
  if (theFrame) theFrame.reload().catch(() => {})
}
```

### Security

#### CSRF bypass for agent endpoints

```typescript
// app/middleware/skip-csrf.ts
if (context.url.pathname === '/admin/support-agent' || context.url.pathname.startsWith('/admin/support-agent/')) {
  return next()
}
```

#### Rate limiting

```typescript
const agentRateLimiter = createRateLimiter({ windowMs: 10_000, perKey: true, maxAttempts: 5 })
if (!agentRateLimiter.attempt(ip)) {
  return new Response(
    sseEncoder.encode(`event: agent-error\ndata: ${JSON.stringify({ error: 'Too many requests' })}\n\n`),
    { status: 429, headers: sseHeaders() },
  )
}
```

#### Path validation (defense in depth)

Validate paths on both server (tool `execute`) and client (before `frame.src = href`) to prevent prompt injection navigation to malicious URLs.

#### Header provenance of `X-Agent-Thread` (review note)

Only the client SSE replay carries `X-Agent-Thread` — a runtime frame fetch
never does (the `data-agent-form` marker exists because of that asymmetry). The
header value originates from the server side of the same conversation: the
rendered page's thread anchor DOM or the stream's own SSE `start`/reconnect
payloads, never user input. It is still reflected back as a request header, so
an origin-validated (signed thread-token) source would be the
header-injection-safe ideal. Recorded as a note in
`app/assets/streams/public/support-agent-controller.ts` (`frameFormSubmit`);
intentionally not reworked — the fix needs a server-issued token mechanism.

---

## Support-Agent Panel POST Forms: data-rmx-target Evaluation

**Source:** session 2026-10-16 (interactivity item #3 research; implemented the
same day). Mechanism re-checked 2026-12-21 at preview release
`v0.0.20261221-main-0b14d054` / source `0b14d054` (remix 3.5.0,
`@remix-run/component` 1.5.0; `src/runtime/frame.ts:2917` guards `onFormData`
with `event.currentTarget !== null || event.defaultPrevented` since #12391, and
`src/runtime/run.ts:1150` still reads `data-rmx-target`).

### Problem

`support-agent-stream.tsx`'s `handleFrameFormSubmit` originally intercepted
**every** POST form submitted inside `#support-agent-frame-container`
(`PANEL_CONTAINER_ID`) and replayed it over the plain fetch transport
(`support-agent-controller.ts` → `frameFormSubmit`, with `X-Agent-Thread`).
It never read the form's `data-rmx-target`, and the blanket intercept hid a
real attribute bug (fixed in item #3):

- `app/utils/frame-target.ts` `getSelfFrameTarget()` used to resolve only
  `frames.agentEventsPanel`; a `support-agent-panel` render fell back to
  `frames.adminContent`, so grid forms loaded into the support panel emitted
  `data-rmx-target="admin-content"` — pointing at the **outer** frame. A
  deferred-to-runtime submit would swap the outer `admin-content` frame and
  tear down the host support page: the exact "agent dialog disappears" bug
  `getSelfFrameTarget()` was written to fix for the agent-events panel.
  `selfFrameTarget()` now passes both panels through (unit cases in
  `frame-target.test.ts`, integration case in `resources.test.ts`).

### Runtime mechanics (why ownership is a real decision)

Vendor form interception resolves through an **uncanceled** native submit:
`createFormNavigationResolver`'s `onFormData` bails while the submit event is
still dispatching or was canceled — `event.currentTarget !== null ||
event.defaultPrevented` (`frame.ts:2917` at source `0b14d054`), so

- an app listener that calls `e.preventDefault()` in the `submit` handler
  cancels the submission entirely — no `formdata`, no runtime frame fetch;
  the replay owns the form;
- a form the app does **not** cancel is frame-fetch'd by the runtime with
  `X-Remix-Target` = the form's/submitter's `data-rmx-target` — with the real
  `FormData` (CSRF token intact) but **no `X-Agent-Thread`**: the runtime adds
  no application headers, and the outer document request never carried the
  header, so frame sub-headers do not include it.

A runtime frame fetch therefore can never trigger an `X-Agent-Thread` JSON
branch.

### Per-form decision

POST forms that can render inside the support panel (the panel is navigated by
the agent's `routeNavigate` to any admin route):

| Form | `data-rmx-target` emitted | Agent JSON branch | Decision |
| --- | --- | --- | --- |
| Resources create | `getSelfFrameTarget()` → `support-agent-panel` (post-fix) | yes (`resources/controller.tsx:218`) | **Client replay owns it** (carries `data-agent-form="true"`). A runtime fetch cannot carry `X-Agent-Thread`, so the pending `ask_user` gate would stall. |
| Offering-configs create (`admin-offering-configs-page.tsx`) | `getSelfFrameTarget()` → `support-agent-panel` (the form had **no** target before item #3) | yes (`offering-configs/controller.tsx:371`) — only the `create` handler; `update` has none | **Client replay owns it** (carries `data-agent-form="true"`); this is the chain's second form. |
| Resources/others DELETE forms (`RestfulForm`), page-size control, misc admin POST forms | `getSelfFrameTarget()` or hardcoded → now panel-correct for grid pages | no | **Deferred to the runtime** once the target names the panel: the submit proceeds uncanceled and the runtime frame-navigates the panel in place (real `FormData`, CSRF token intact, but no `X-Agent-Thread`). |
| Gate forms (`support-agent-approval` / `-question`) | none; rendered in the chat area, **not** the panel container | yes (SSE transport) | Out of scope — owned by the chat-level submit upgrade. |

### Resolution of the target/marker collision (recorded decision, user-confirmed)

After `getSelfFrameTarget()` learned `supportAgentPanel`, the agent-aware
create forms emit the **same** target as the defer-able non-agent forms, so the
target alone cannot express ownership. The intercept therefore needs a second
signal, chosen as a server-rendered marker:

- `support-agent-controller.ts` exports `AGENT_FORM_ATTRIBUTE`
  (`data-agent-form`) and the pure `deferPanelFormToRuntime(formTarget,
  agentAwareForm, panelTarget)` decision.
- The agent-aware create forms (`AdminResourcesCreatePanel`,
  offering-configs create panel) render `data-agent-form="true"`.
- `support-agent-stream.tsx` `handleFrameFormSubmit` defers only when
  `deferPanelFormToRuntime(...)` is true — i.e. the form targets the panel AND
  is not agent-marked — and replays everything else
  (`preventDefault` + `frameFormSubmit`).

Alternatives considered (rejected): gating deferral on agent state
(`resolveThreadId()`/pending gate) — weakens the "never defer" guarantee and
couples the intercept to thread lifecycle; literal target-only deferral —
strands a pending `ask_user` gate on every create submission.

### Related

- `agent-routing.md` — the X-Agent-Thread JSON branch and the
  intercept this decision constrains
- `remix3-frame-cliententry/references/remix3-frame-cliententry/frame-navigation.md` — vendor frame
  interception background (pre-#11668 history is stale: this build intercepts
  at the Navigation API level, not pointer level)
