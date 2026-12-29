# Workflow Gotchas (resume/abort, step types, reconnect)

Consolidated from: `resume-abort-race.md`, `step-schema-types.md`, `reconnect-and-error-mapping.md`. Each section keeps the original app seams and traps; vendor API detail stays in the installed guides and package READMEs.

## Resume/Abort Race

### What This Covers

The SSE resume/abort race when a client aborts a stream and then resumes a suspended Mastra workflow. Read this when using `closeOnSuspend: false` with SSE and server-side state (Map/cache) tracking the workflow.

### Problem

When using Mastra workflows with `closeOnSuspend: false` and SSE streaming:

1. Client POSTs to start a workflow → server streams SSE events via `run.stream()`
2. Workflow hits a `suspend` step → stream pauses (not closed)
3. Client displays confirm/cancel UI
4. User clicks confirm → client calls `abortStream()` (cancels the original fetch) → then POSTs to `/resume`
5. Server detects the aborted request → `pipeWorkflowStream` returns → cleanup runs (e.g., `Map.delete`)
6. Resume handler starts → tries to read the Map entry → it's gone → fallback to wrong workflow → crash

The cleanup step races with the resume request. Sometimes the resume reads the map first (works), sometimes the cleanup runs first (fails).

```
Client                          Server
  │                               │
  │  POST /workflow (SSE)         │
  │──────────────────────────────▶│  run.stream(closeOnSuspend: false)
  │                               │
  │  SSE: workflow-step-suspended │
  │◀──────────────────────────────│
  │  [User clicks confirm]        │
  │  abortStream()                │
  │  │                            │
  │  │  request signal abort─────▶│  cleanup → Map.delete(entry)
  │  │                            │
  │  POST /workflow/resume        │
  │──────────────────────────────▶│  Map.get(entry) → undefined ✗
  │                               │  → wrong workflow → error
```

### Solution

**Do not rely on server-side state that gets cleaned up on request abort.** Instead, pass the workflow ID through the SSE events to the client, and have the client send it back on resume.

##### 1. Include `workflowId` in the SSE `start` event

```typescript
// Server: when starting a workflow run
controller.enqueue(sseEvent('start', {
  runId: stream.runId,
  workflowId: 'myWorkflow'  // ← explicit, survives abort/cleanup
}))
```

##### 2. Store `workflowId` client-side

```typescript
// Browser SSE handler
let currentWorkflowId: string | null = null

// In the SSE parser:
if (eventType === 'start') {
  currentRunId = parsed.runId || null
  currentWorkflowId = parsed.workflowId || null  // ← store it
}
```

##### 3. Send `workflowId` back on resume

```typescript
// Browser resume handler
async function handleResume(confirmed: boolean) {
  let body = new FormData()
  body.set('runId', currentRunId)
  body.set('confirmed', String(confirmed))
  body.set('workflowId', currentWorkflowId || '')  // ← send it back
  startStream('/workflow/resume', { method: 'POST', body })
}
```

##### 4. Use `workflowId` from the request on the server

```typescript
// Server resume handler
let workflowId = context.formData.get('workflowId')?.toString()
let wfId = workflowId || fallbackMap.get(runId) || 'defaultWorkflow'
let wf = mastra.getWorkflow(wfId)
```

### Alternative: Don't clean up the map on abort

If the map only stores small string values (no memory pressure), simply don't delete entries on abort. The map entry survives the race:

```typescript
// In the stream handler — just skip the delete
workflowRunMap.set(stream.runId, 'myWorkflow')
// ... pipe stream ...
// DON'T: workflowRunMap.delete(stream.runId) — races with resume
```

### Root Cause

The browser's `abortStream()` cancels the original fetch, which aborts the server's request signal. The abort handler in `pipeWorkflowStream` runs asynchronously. The resume POST arrives at the server before or after this abort handler runs — there is no guaranteed ordering.

## Step Schema Type Compatibility

### What This Covers

Mastra Workflow's strict TypeScript schema compatibility between steps. Read this when `.parallel()` or `.then()` chains produce `inputSchema`/`outputSchema` type errors.

### Problem

Mastra Workflows enforce strict TypeScript type compatibility between step schemas:

1. **`.parallel([stepA, stepB])`** — All parallel steps must have input schemas compatible with the workflow's `inputSchema`. A step declared with `inputSchema: z.object({})` (empty schema) cannot be placed in a parallel array where the workflow input is `{ targetUserId: number }`. TypeScript error:
   ```
   Property 'targetUserId' is missing in type 'Record<string, never>'
   ```

2. **`.then(stepA).then(stepB)`** — Step B's `inputSchema` must be compatible with Step A's `outputSchema`. If Step A outputs `{ found, user }` and Step B expects `{ targetUserId }`, TypeScript errors.

### Solution

**Option A: Compose workflows at the executor level (recommended)**

Instead of trying to fit incompatible steps into a single workflow, run separate workflows in parallel from the executor and combine their outputs:

```typescript
// workflow-executor.ts
export async function executeCombinedWorkflow(input: {
  targetUserId: number
}): Promise<CombinedResult> {
  let [resultA, resultB] = await Promise.all([
    (async () => {
      let wf = _mastra.getWorkflow('workflowA')
      let run = await wf.createRun({ resourceId: String(input.targetUserId) })
      return run.start({ inputData: input })
    })(),
    (async () => {
      let wf = _mastra.getWorkflow('workflowB')
      let run = await wf.createRun({ resourceId: 'static-key' })
      return run.start({ inputData: {} })
    })(),
  ])
  return { ...resultA, ...resultB }
}
```

**Option B: Merge steps with compatible schemas**

If the steps are logically sequential and share the same input context, merge them into a single step:

```typescript
const combinedStep = createStep({
  id: 'lookup-and-count',
  inputSchema: z.object({
    targetUserId: z.number().positive(),
  }),
  outputSchema: z.object({
    found: z.boolean(),
    user: z.object({ ... }).optional(),
    pendingCount: z.number(),
    error: z.string().optional(),
  }),
  execute: async ({ inputData }) => {
    let user = await lookupUser(inputData.targetUserId)
    let count = await countAppointments(inputData.targetUserId)
    return { found: true, user, pendingCount: count }
  },
})
```

**Option C: Sequential chain with passthrough**

Make earlier steps pass through fields needed by later steps in their output schema:

```typescript
.then(step1) // outputs { found, user, targetUserId (passthrough) }
.then(step2) // expects { targetUserId }
```

## Reconnect and Error Mapping

### What This Covers

Two workflow lifecycle traps around a run that finished or suspended without the client watching: reader cancellation does not abort the run (so reconnect logic must not treat `running` as stale), and a failed run's `result.error` is a plain object that stringifies to `[object Object]`.

### Reader Cancellation Does Not Abort the Run

A client reload / page close cancels the SSE reader. Because `stream()` / `resumeStream()` call `_start()` and the `ReadableStream` only *watches* events, cancelling the reader does **not** abort the workflow run — the run continues executing server-side and can still suspend and persist its snapshot.

This silently breaks "reconnect-on-reload" designs: a reload mid-flight leaves the index row `running` with a `NULL` suspend payload while the snapshot later becomes `suspended`. Treating `running` as stale (clearing the row) orphans the gate even though the run is recoverable.

```
Client reloads
  → SSE reader cancelled (request signal aborts)
  → pipeWorkflowStream returns on signal.aborted
  → onRunState never fires markSuspended
  → BUT _start() continues in the background
  → run reaches confirm gate, suspends, snapshot persists
  → index row: status='running', suspend_payload=NULL
  → snapshot: status='suspended' with gate payload
```

#### Solution

1. **Never treat a live `running` snapshot as stale.** On reconnect, a `running` status means "still in flight" — keep the index row and surface nothing; a later reconnect recovers it. Only clear the row when the run is gone from storage or terminal (`success`/`failed`/`canceled`).
2. **Source the gate payload from the snapshot, not the index.** The SSE loop can die before `markSuspended` runs, so the index payload may be `NULL` while the snapshot is already `suspended`. Fall back to the snapshot's suspended step payload (`row.suspendPayload ?? snapshot.suspendPayload`); the snapshot `steps` retain it per step (`status === 'suspended'`).
3. **Treat a resolver failure as "run unavailable", not a 500.** Unknown workflow id or storage down → clear the stale pointer + return `none`.

```typescript
// reconnect handler
let run = await resolver(workflowId, runId).catch(() => null)
if (!run) { await clear(row); return none }        // gone → stale
if (run.status === 'running') return none           // in flight → keep row
if (run.status !== 'suspended') { await clear(row); return none } // terminal
let payload = row.suspendPayload ?? run.suspendPayload  // NULL-payload window
```

### Tool-Invoked Runs Must Forward the Caller's Abort Signal

The reconnect behavior above is intentional for long-lived Agent-Events/chat streams that may be re-attached after a reload. It is **not** correct for a Mastra tool that starts a short side-effecting workflow during an agent turn: if the caller cancels the turn, the tool's `context.abortSignal` aborts, but `run.start()` will not observe it unless the app registers cancellation. In this app:

- `app/actions/mastra/tools/customer-tools.ts` forwards `context.abortSignal` to every `queryRows` call and to `executeBookingWorkflow` / `executeCancellationWorkflow`; `cancelAllAppointments` re-checks it between the initial query and the workflow fan-out.
- `app/actions/mastra/tools/support-tools.ts` forwards `context.abortSignal` to every `queryRow`/`queryRows` call and checks it before/after direct `db.*` reads and between multi-step reads (`getAdminStats`, `generatePdfReport`) (2026-12-29 §14 re-audit).
- `app/actions/mastra/workflow-executor.ts` links the signal to `run.cancel()` (`linkRunCancellation()`) and rethrows the abort reason before/after `run.start()`.
- The deliberate reader-cancel exception remains: `app/utils/agent-chat.ts` / `agent-chat-durable.ts` abort the agent run signal, while Agent-Events' `_runFactory` workflows are allowed to continue so a reload can recover a suspended snapshot.

Guard: `app/actions/mastra/tools/customer-tools.test.ts` §"cancelAllAppointments stops before querying when the tool signal is aborted".

### Failed-Run `result.error` Is a Plain Object, Not an Error

When a workflow step throws and the run ends `failed`, `run.start()` resolves with `result.status === 'failed'` and `result.error` — but that error is a **plain serialized object, not an `Error` instance** (verified against `@mastra/core` 1.72.0; the run-result type is `SerializedError` in `node_modules/@mastra/core/dist/workflows/types.d.ts`). The common executor mapping silently destroys it:

```ts
error: result.status === 'failed' ? String(result.error) : 'unknown_error'
```

→ `"[object Object]"`. The real message (e.g. `'Audit log write failed; action rolled back'` or a FK-violation detail) never reaches the admin, the SSE report, or a test assertion. The loss happens at the mapping boundary, not at the throw site — a `JSON.stringify(result.error)` probe after the executor showing the string `"[object Object]"` proves the object was already stringified somewhere upstream of your log.

#### Solution

Extract shape-agnostically at one choke point; use it for every failed-run mapping:

```ts
function runErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  if (error && typeof error === 'object') {
    let e = error as { message?: unknown }
    if (typeof e.message === 'string') return e.message
    return JSON.stringify(error)
  }
  return String(error)
}
```

```ts
error: result.status === 'failed' ? runErrorMessage(result.error) : 'unknown_error',
```

## Scheduled Workflows and the Worker Loop

### What This Covers

A workflow declares `schedule: { cron, timezone }` and is registered on `Mastra`, but it never fires in this app; or a run interrupted by a restart is never recovered. Read this when adding a scheduled workflow or changing either server entrypoint.

### Problem

Constructing `Mastra` does not start its scheduler/worker loop. The generated `mastra dev` / `mastra build` server starts it; a custom server adapter must call `mastra.startWorkers()` itself. The installed vendor docs state the rule directly: without this call, schedules are saved but never fire (`node_modules/@mastra/core/dist/docs/references/docs-workflows-scheduled-workflows.md` § "Execution engine"; `docs-deployment-workers.md` § "Start background workers"). This app's `server.ts` and `server.bun.ts` are custom `serve()` / `Bun.serve()` entries, so both must own the call. The same loop runs the default-engine workflow recovery pass, so an interrupted run is not restarted without it.

### Solution

```ts
// server.ts and server.bun.ts
await initializeAppDatabase()
if (!isTest) await mastra.startWorkers()

// shutdown, after server.stop() and before closeAppDatabase()
if (!isTest) {
  try {
    await mastra.stopWorkers()
  } catch (error) {
    console.error('[shutdown] failed to stop Mastra workers:', error)
  }
}
```

- Gate the start on `isTest`: every test worker shares one DB and would otherwise run scheduler/recovery loops.
- Keep `stopWorkers()` before closing the app pool; a teardown failure logs and continues so DB/asset cleanup still runs.
- The installed `@mastra/pg` store supports the `schedules` domain; the missing piece is lifecycle wiring, not storage.
- The app's cron is a workflow declaration (`bookingReminderWorkflow` → `0 8 * * * Europe/Berlin`), not a route, so no request path can trigger it.

### Verification

- One-off: in a `NODE_ENV=development` process, `await mastra.startWorkers()`, assert `mastra.scheduler?.isRunning === true` and `mastra.getWorkflow('bookingReminderWorkflow').getScheduleConfigs()` returns `{ cron: '0 8 * * *', timezone: 'Europe/Berlin' }`, then `await mastra.stopWorkers()` and exit.
- `app/actions/mastra/workers-wiring.test.ts` pins the start/stop calls in both entrypoints.
- `app/actions/mastra/workflows.test.ts` keeps the reminder cron declared on the registered workflow; `server-startup.test.ts` still covers graceful shutdown under `NODE_ENV=test`.

## When to Use

- Building a reconnect / re-attach flow for a suspended Mastra workflow gate
- The client cancels the SSE stream (reload, nav away) and you later need to recover the run state from the snapshot
- An index/cache row says `running` but the snapshot says `suspended`
- An executor (or any `run.start()` consumer) maps failed runs to `error?: string`
- A test asserting a failed run's error text receives `"[object Object]"`
- Admin-facing reports show `[object Object]` after a workflow failure
- A workflow declares `schedule: { cron }` but never runs, or no schedule appears
- Changing the Mastra boot/shutdown path or adding a Node/Bun server entrypoint
- A run interrupted by a restart is never recovered
