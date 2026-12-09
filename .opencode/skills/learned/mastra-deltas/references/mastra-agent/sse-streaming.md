# Streaming via SSE (Single-Request Pattern)

## What This Covers

Streaming `agent.stream()` output over SSE in one POST request. Read this when replacing the two-connection POST + EventSource protocol, adding `askUserTool` questions, or resuming a snapshot-suspended agent.

- Server controller, `pipeStream` helper, and SSE headers
- Client `fetch()` + `getReader()` consumer and the SSE event contract
- `askUserTool` suspension vs `requireApproval`
- The `requireToolApproval` snapshot loss on resume

For tool-result extraction, see `message-handling.md`. For model construction, see `model-config.md`.

## Problem

The standard Mastra streaming pattern in Remix 3 uses two connections:

1. **POST** to `/agent-path` → calls `agent.stream(message)` → stores `fullStream` in an in-memory stream-store → returns `{ runId }` as JSON
2. **GET** `/agent-path/stream/:runId` → reads the stored stream via EventSource → pipes chunks as SSE events

This requires an in-memory stream-store with TTL cleanup, a separate SSE endpoint with duplicate auth, two-connection lifecycle, and runId bookkeeping.

## Solution

Call `agent.stream()` inside the POST action handler's `ReadableStream.start` function, emit a `start` SSE event, then pipe the agent's `fullStream` directly into the same response body.

### Server (controller)

```typescript
async action(context) {
  let threadId = context.formData.get('threadId')?.toString() || crypto.randomUUID()

  let body = new ReadableStream({
    start: async (controller) => {
      try {
        let agent = mastra.getAgent('supportAgent')
        let output = await agent.stream(message, {
          memory: { thread: threadId, resource: String(user.id) },
        })
        controller.enqueue(
          sseEncoder.encode(
            `event: start\ndata: ${JSON.stringify({ runId: output.runId, threadId })}\n\n`,
          ),
        )
        pipeStream(output.fullStream, controller, context.request.signal, output.runId)
      } catch (err) {
        controller.enqueue(sseEncoder.encode(`event: agent-error\ndata: ...\n\n`))
        try { controller.close() } catch { /* already closed */ }
      }
    },
  })

  return new Response(body, { headers: sseHeaders() })
}
```

### `cancel()` is the disconnect hook (remix #12190)

The request-signal `abort` listener is not the only teardown path. Since remix #12190 `remix/fetch-router` cancels the body of a response abandoned by an aborted request, and `createRequestListener` cancels the response reader when the HTTP connection closes. In this single-request pattern the response body owns the agent call, so the `ReadableStream` needs an underlying `cancel()` that aborts the run signal (stop the model call) and clears any timer/listener. The app's `createAbortScope()` / `createRunSignal().abort()` (`app/utils/agent-sse.ts`) make that idempotent with the abort handler, and `sseRunResponse()` (`app/utils/agent-sse.ts:160`) owns the whole run lifecycle — run signal, `cancel()` hook, terminal close — for all six chat SSE streams in `app/utils/agent-chat.ts` and `app/utils/agent-chat-durable.ts`, so a new stream cannot forget it; `app/utils/agent-chat-cancel.test.ts` cancels the body and asserts the abort signal plus the settled pointers. Without the hook, "stream dies with request" is false: the HTTP write stops but the agent run keeps executing.

### pipeStream helper

```typescript
function pipeStream(
  fullStream: ReadableStream,
  controller: ReadableStreamDefaultController,
  signal: AbortSignal,
  runId?: string,
) {
  let reader: ReadableStreamDefaultReader<unknown>
  let closed = false

  function closeOnce() {
    if (closed) return; closed = true
    try { controller.close() } catch { /* already closed */ }
  }

  ;(async () => {
    reader = fullStream.getReader()
    if (signal.aborted) { reader.cancel().catch(() => {}); closeOnce(); return }
    signal.addEventListener('abort', () => { reader?.cancel().catch(() => {}); closeOnce() }, { once: true })

    try {
      while (true) {
        let { done, value } = await reader.read()
        if (done) break
        if (signal.aborted) { closeOnce(); return }
        if (!value || typeof value !== 'object') continue

        let chunk = value as Record<string, unknown>
        let result = filterAndForward(chunk, controller, runId)
        if (result === 'suspended') {
          reader?.cancel().catch(() => {})
          closeOnce()
          return
        }
      }
      closeOnce()
    } catch (err) {
      controller.enqueue(sseEncoder.encode(`event: stream-error\ndata: ...\n\n`))
      closeOnce()
    }
  })()
}
```

### SSE headers

```typescript
function sseHeaders() {
  let headers = new SuperHeaders()
  headers.contentType = { mediaType: 'text/event-stream' }
  headers.cacheControl = { noCache: true, noStore: true }
  headers.connection = 'keep-alive'
  headers.set('X-Accel-Buffering', 'no')
  return headers
}
```

### Client-side

Replace EventSource with `fetch()` + `response.body.getReader()`:

```typescript
async function startStream(url: string, init: RequestInit) {
  let res = await fetch(url, { ...init, signal })
  let reader = res.body!.getReader()
  let decoder = new TextDecoder()
  let buffer = ''

  while (true) {
    let { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let parts = buffer.split('\n\n')
    buffer = parts.pop() || ''

    for (let part of parts) {
      let lines = part.split('\n')
      let eventType = ''
      let data = ''
      for (let line of lines) {
        if (line.startsWith('event: ')) eventType = line.slice(7)
        else if (line.startsWith('data: ')) data = line.slice(6)
      }
      if (!data) continue
      let parsed = JSON.parse(data)
      // Handle each event type: start, message, navigate, question, etc.
    }
  }
}
```

### Prefer the shared `readEventStream` (with early-stop support)

All three agent clients (`/chat`, `/admin/support-agent`, `/admin/agent-events`)
consume frames through `app/assets/streams/public/read-sse.ts` instead of each
hand-rolling `getReader()`. The shared reader parses `event:`/`data:` frames
(JSON with a raw-string fallback, tolerant of `event:` with or without the
space), reassembles frames split across chunks, skips empty frames, accepts
`{ signal }` and cancels the body on abort, and lets `onEvent` return `false`
to stop reading. It resolves `true` when it stopped early, `false` on exhaustion.

**The consolidation trap:** an early `return` from the original for-over-frames
loop also skipped everything *after* the loop. Routing that loop through a naive
shared reader resumes the caller's post-loop code, which can re-enable UI that
must stay disabled. In `/admin/support-agent`, `question`/`suspension`/
`complete`-with-`pendingQuestion` used `reader.cancel(); return` specifically to
leave the composer disabled while an approval gate was pending; the naive shared
reader let the post-loop `setFormEnabled(true)` run and re-enabled the composer.

Fix: return `false` from the handler on those frames and gate the caller's
cleanup on the reader's `stopped` result:

```ts
let stopped = await readEventStream(
  res,
  (type, data) => {
    // …
    if (type === 'suspension') {
      showSuspension(payload)
      return false
    }
  },
  { signal },
)

if (!stopped && !pendingQuestion) {
  hideThinking()
  setFormEnabled(true)
}
```

### SSE event types

| Event          | Payload                                                   | Client action                                           |
| -------------- | --------------------------------------------------------- | ------------------------------------------------------- |
| `start`        | `{ runId, threadId }`                                     | Store for question/answer flow                          |
| `message`      | `{ text }`                                                | Append to streaming text                                |
| `navigate`     | `{ href, target, history }`                               | `frame.src = href; frame.reload(); history.pushState()` |
| `question`     | `{ runId, toolCallId, question, options, selectionMode }` | Show question UI                                        |
| `suspension`   | `{ toolCallId, toolName, args }`                          | Show approval UI; POST to tool-decision                 |
| `tool-result`  | `{ toolCallId, toolName, result }`                        | Optional display                                        |
| `tool-error`   | `{ toolCallId, toolName, error }`                         | Show error                                              |
| `complete`     | `{}`                                                      | Stream ended, re-enable form                            |
| `agent-error`  | `{ error }`                                               | Show error                                              |
| `tripwire`     | `{ reason, processorId }`                                 | Show the reason and emit `complete` (see `references/mastra-agent/classifiers-and-evals.md`) |
| `stream-error` | `{ error }`                                               | Show error                                              |

### Keep the client's handlers and `filterAndForward` in sync

The shared filter forwards only a subset of Mastra's chunk types. A client entry
that moves from its own inline pipe to the shared `pipeStream` keeps its
`handleEvent` branches, but branches for unforwarded types become dead code — and
any DOM branch that depends on them silently no-ops.

Real regression (`/chat`): tool cards and the booking slot picker stopped
rendering because `appendToolCard` was reachable only from
`tool-call-input-streaming-start`, which the shared filter did not forward.
`appendToolResult` then found no card and returned early, so a `tool-result`
carrying `slots` produced nothing. No error, no log.

Rules:

1. **Diff the contracts when a client switches to the shared pipe.** Compare the
   types in the client's `handleEvent` with the `type ===` branches in
   `filterAndForward`, and forward every type the client still handles using the
   payload shape the old inline filter used:
   - `tool-call-input-streaming-start` → `{ toolCallId, toolName }`
   - `tool-call-delta` → `{ toolCallId, toolName, argsTextDelta }`
   - `tool-call` → `{ toolCallId, toolName, args }`
   - `step-finish` → `{ reason: payload.stepResult?.reason, usage: payload.output?.usage }`
   - `reasoning-start` / `reasoning-delta` / `reasoning-end`
2. **Never gate a required DOM branch on an optional event.** `tool-result` can
   arrive without a preceding streaming-start chunk; create the container lazily
   so the result (and any nested UI, like the slot picker) still renders.
3. **Test through the real client entry** — feed a `tool-result` frame with no
   preceding start chunk and assert the downstream node exists. A re-simulated
   DOM copy cannot catch this.

Note: the shared filter gates suspension on an `onSuspension` hook — without one,
`tool-call-approval` is forwarded but the read loop does not stop. See
`references/mastra-agent/gate-lifecycle.md` for the durable-gate side.

## askUserTool Integration

Mastra's `askUserTool` uses a different suspension mechanism than `requireApproval`:

| Aspect            | `requireApproval`                | `askUserTool`                                                                      |
| ----------------- | -------------------------------- | ---------------------------------------------------------------------------------- |
| Stream chunk type | `tool-call-approval`             | `tool-call-suspended`                                                              |
| Resume method     | `approveToolCallGenerate`        | `resumeStream(resumeData, { runId })`                                              |

### filterAndForward: handle both suspension types

```typescript
function filterAndForward(
  chunk: Record<string, unknown>,
  controller: ReadableStreamDefaultController,
  runId?: string,
): 'suspended' | undefined {
  let p = chunk.payload as Record<string, unknown> | undefined
  let type = chunk.type as string

  function fwd(type: string, data: unknown) {
    controller.enqueue(sseEncoder.encode(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`))
  }

  if (type === 'tool-call-approval') {
    fwd('suspension', {
      toolCallId: p?.toolCallId,
      toolName: p?.toolName,
      args: p?.args,
    })
    return 'suspended'
  }

  if (type === 'tool-call-suspended') {
    let sp = p?.suspendPayload as
      | { question?: string; options?: { label: string; description?: string }[]; selectionMode?: string }
      | undefined
    if (sp?.question) {
      fwd('question', {
        runId,
        toolCallId: p?.toolCallId,
        question: sp.question,
        options: sp.options ?? null,
        selectionMode: sp.selectionMode ?? 'single_select',
      })
    }
    return 'suspended'
  }

  if (type === 'tool-result') {
    let result = p?.result as Record<string, unknown> | undefined
    if (result?.type === 'route' && typeof result.path === 'string') {
      fwd('navigate', { href: result.path, target: 'lists-content', history: 'push' })
    } else {
      fwd('tool-result', { toolCallId: p?.toolCallId, toolName: p?.toolName, result, isError: p?.isError })
    }
  }
}
```

### Answer endpoint (resumeStream)

```typescript
async answer(context) {
  let runId = context.formData.get('runId')?.toString()
  let answerRaw = context.formData.get('answer')?.toString()
  let toolCallId = context.formData.get('toolCallId')?.toString() || undefined
  let selectionMode = context.formData.get('selectionMode')?.toString()

  if (!runId || !answerRaw) {
    return new Response(
      sseEncoder.encode(`event: agent-error\ndata: ${JSON.stringify({ error: 'Missing runId or answer' })}\n\n`),
      { status: 400, headers: sseHeaders() },
    )
  }

  let resumeData: unknown = answerRaw
  if (selectionMode === 'multi_select' && answerRaw.startsWith('[')) {
    try { resumeData = JSON.parse(answerRaw) } catch { /* keep as string */ }
  }

  let body = new ReadableStream({
    start: async (controller) => {
      try {
        let agent = mastra.getAgent('supportAgent')
        let output = await agent.resumeStream(resumeData, { runId, toolCallId })
        controller.enqueue(
          sseEncoder.encode(`event: start\ndata: ${JSON.stringify({ runId: output.runId })}\n\n`),
        )
        pipeStream(output.fullStream as unknown as ReadableStream, controller, context.request.signal)
      } catch (err) {
        controller.enqueue(sseEncoder.encode(`event: agent-error\ndata: ${JSON.stringify({ error: 'Failed to resume' })}\n\n`))
        try { controller.close() } catch { /* already closed */ }
      }
    },
  })

  return new Response(body, { headers: sseHeaders() })
}
```

### Client answer flow

```typescript
async function handleAnswer(answer: string) {
  if (!pendingQuestion || !answer) return
  let body = new FormData()
  body.set('runId', pendingQuestion.runId)
  body.set('answer', answer)
  body.set('selectionMode', pendingQuestion.selectionMode)
  if (pendingQuestion.toolCallId) body.set('toolCallId', pendingQuestion.toolCallId)
  if (currentThreadId) body.set('threadId', currentThreadId)
  startStream('/agent/answer', { method: 'POST', body })
}
```

Only hide the question card and clear `pendingQuestion` **after** `startStream` begins — otherwise a network error strands the suspended agent run.

## requireToolApproval Snapshot Loss

When a tool requires approval, Mastra persists a snapshot to storage. The snapshot **cannot serialize JavaScript functions**. When you call `approveToolCallGenerate()` or `declineToolCallGenerate()` to resume, the `requireToolApproval` function is gone. The resumed agent executes the tool without the approval gate.

```typescript
// Initial stream — gates readTestFile
let output = await agent.stream(message, {
  requireToolApproval: (ctx) => ctx.toolName === 'readTestFile',
})

// ... later, on approval:
// ❌ requireToolApproval is lost from snapshot
let result = await agent.approveToolCallGenerate({ runId, toolCallId })
// resumed agent may bypass the approval check
```

Re-pass `requireToolApproval` to all resume methods:

```typescript
const requireApproval = (ctx: { toolName: string }) =>
  ctx.toolName === 'readTestFile'

// Initial stream
let output = await agent.stream(message, {
  requireToolApproval: requireApproval,
})

// ✅ Re-pass on resume
let result = await agent.approveToolCallGenerate({
  runId, toolCallId,
  requireToolApproval: requireApproval,
})

let declined = await agent.declineToolCallGenerate({
  runId, toolCallId,
  requireToolApproval: requireApproval,
})
```

Suspect this issue when approval works on the first tool call but is silently bypassed on subsequent calls, the tool executes without the expected prompt after approving/declining, or the resumed run permits tool calls that were previously gated.

## Key Differences from Two-Connection Pattern

| Aspect          | Two-connection                  | Single-request                 |
| --------------- | ------------------------------- | ------------------------------ |
| Requests        | POST (start) + GET (SSE stream) | One POST                       |
| Server state    | stream-store.ts with TTL        | None — consumed inline         |
| Client protocol | fetch + EventSource             | `fetch()` + reader             |
| Error handling  | JSON for errors, SSE for stream | SSE for everything             |
| Auth checks     | Separate check on each endpoint | Single check in action         |
| Orphan cleanup  | TTL timers, memory pressure     | Request abort + body `cancel()` stop the producer |
| Proxy timeout   | SSE open indefinitely           | Same — open for agent duration |

## ReadableStream Race Resolution via Drain-and-Rebuild

### Problem

When a library exposes a `fullStream` getter (or similar) that creates a new `ReadableStream` via `source.pipeThrough(new TransformStream())` each time it's accessed, the underlying `source` stream can only be consumed once. If the library's internal logic also reads from the same getter (e.g., a broadcast or subscriber mechanism), a race condition occurs:

```
Library internal:  startBroadcast() → output.fullStream → locks baseStream  [async .then()]
Your code:         setStream(runId, { fullStream: output.fullStream })       [synchronous]
```

The winner locks `baseStream`; the loser gets an empty/broken stream. When your code loses, the stored stream produces negligible data (~2 bytes of SSE), and the client receives no events.

### Solution

Drain the stream into an in-memory array **immediately** (synchronously after the async call returns, before the library's microtask runs), then create a fresh `ReadableStream` from the buffer:

```typescript
async function drainAndRebuild(stream: unknown): Promise<ReadableStream<unknown>> {
  let parts: unknown[] = []
  let reader = (stream as ReadableStream<unknown>).getReader()
  try {
    while (true) {
      let { done, value } = await reader.read()
      if (done) break
      parts.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  return new ReadableStream({
    start(controller) {
      for (let part of parts) {
        controller.enqueue(part)
      }
      controller.close()
    },
  })
}
```

Usage:

```typescript
// Before (race-prone):
setStream(output.runId, {
  fullStream: output.fullStream, // library may have already consumed this
})

// After (race-free):
let buffered = await drainAndRebuild(output.fullStream)
setStream(output.runId, {
  fullStream: buffered,
})
```

#### How it works

1. `getReader()` locks and starts reading the stream
2. `await reader.read()` pulls all chunks into an array
3. `finally { reader.releaseLock() }` ensures cleanup even on error
4. A new `ReadableStream` is created that enqueues the buffered parts in order, then closes

The buffer holds all stream events in memory until the downstream consumer drains it. For typical agent/LLM responses (<100KB), this is negligible. For long streams (e.g., streaming audio), consider alternative approaches.

### Trade-offs

| Aspect | Before (direct fullStream) | After (drainAndRebuild) |
|--------|---------------------------|-------------------------|
| Streaming latency | Real-time (events piped as they arrive) | Batched (all events delivered at once after buffer completes) |
| Memory | Minimal (pass-through) | O(stream size) until downstream reads |
| Race safety | Fragile (depends on microtask timing) | Deterministic (buffer wins every time) |

### When to Use

- A third-party library exposes a `ReadableStream` getter that wraps a shared `baseStream`
- You store the stream for later consumption, and the library internally consumes the same getter
- The stored stream intermittently produces empty/no data (~2 bytes)
- The library's internal consumer runs asynchronously (Promise.then, microtask) while your code is synchronous
- You can tolerate a small delay (buffer time) in exchange for deterministic stream delivery

### Variants

#### Error handling during drain
If individual stream errors should be preserved rather than crashing the buffer:

```typescript
async function drainAndRebuild(stream: unknown): Promise<ReadableStream<unknown>> {
  let parts: unknown[] = []
  let reader = (stream as ReadableStream<unknown>).getReader()
  try {
    while (true) {
      let { done, value } = await reader.read()
      if (done) break
      parts.push(value)
    }
  } catch (err) {
    // Preserve the error by creating a stream that errors
    return new ReadableStream({
      start(controller) {
        controller.error(err)
      },
    })
  } finally {
    reader.releaseLock()
  }
  return new ReadableStream({
    start(controller) {
      for (let part of parts) controller.enqueue(part)
      controller.close()
    },
  })
}
```

#### Tee alternative
If your runtime supports it, `stream.tee()` creates two independent branches without buffering:

```typescript
let [branch1, branch2] = output.fullStream.tee()
// Use branch1 for the library, branch2 for your code
```

`tee()` avoids the buffer latency trade-off but pushes memory cost to the branch that is consumed later. Not all `ReadableStream` implementations support `tee()` (notably some `node:stream/web` polyfills).

## SSE stream closes the body before an async durable write lands

### Problem
`pipeStream` calls `closeOnce()` (closing the SSE `ReadableStream` controller) as part of settling a suspension. If a suspension/terminal hook fires a durable write in a **fire-and-forget** `.catch()` promise, the stream body ends and the HTTP response resolves **before** the write commits. Code that reads the durable row right after the stream completes then sees the pre-write state (e.g., a gate still `running` instead of `suspended`), and a reconnect racing the write can surface a stale gate. This is timing-dependent: it passes in isolation and fails under load, so it's easy to misread as a data/logic bug.

### Solution
Make the hook **awaitable** and have the stream-settle path **await it before closing the body**. `pipeStream`'s loop must `await` the hook (so the forwarding function becomes async), and the hook must **return** the write promise — never fire-and-forget it — so the stream settles only after the write lands.

```ts
// hook returns the DB write promise (not a fire-and-forget .catch chain)
onSuspension: (info) =>
  markGateSuspended(user.id, { /* ... */ }).catch((e) => log('write error: ' + String(e))),
```

- **Server side:** return the write promise from the hook; `pipeStream` awaits it *before* `closeOnce()`.
- **Test side:** the test must **fully consume the response body** (e.g., `await parseSSEResponse(response)`) so the stream's `start` callback (including the awaited write) runs to completion before the test reads the durable row.

### When to Use
- A streaming agent endpoint writes durable state (a per-admin gate, a run-owner pointer) from a suspend/terminal hook that runs during stream settle/close.
- A test reads DB state right after `await fetch(...)` and sees a stale value (`running` instead of `suspended`) even though the logic is correct.
- A test passes in isolation but intermittently fails in a full parallel run.
- A reconnect endpoint reads a row that a just-finished stream was expected to update.
