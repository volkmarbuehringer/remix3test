---
name: abort-aware-fallback-paths
description: "Use when an AbortSignal-driven fetch, stream, database call, framework error handler, or async UI operation reaches a catch or fallback path — preserve cancellation instead of turning it into a failure log, 500 response, or stale UI update"
metadata:
  origin: auto-extracted
---

# Abort-Aware Fallback Paths

**Extracted:** 2026-12-27
**Context:** TypeScript/JavaScript code that threads an `AbortSignal` through fetch, streaming reads, database adapters, framework error handlers, or component lifetime cleanup.

## Problem

An aborted `AbortSignal` rejects with a caller-supplied reason, often `AbortError` or `TimeoutError`. Generic fallback code tends to erase that cancellation:

- `response.text().catch(() => '')` turns an aborted error-body drain into a normal fallback message.
- A broad catch converts cancellation into a user-facing error, a `500` response, or a structured failure log.
- Code after an `await` resets busy/form state or replays a navigation after the component is gone.
- A wrapper replaces or combines the signal (for example `AbortSignal.any([request.signal, deadline])`), while an outer framework guard still tracks the original signal. A late rejection can then enter the generic error handler even though the operation was already cancelled or answered.

## Solution

### 1. Never let a fallback catch swallow cancellation

Re-check the signal as the first step of any catch that would swallow or transform an error, and again after every cancellation-capable `await`.

```typescript
let text = ''
try {
  text = await response.text()
} catch (error) {
  if (signal.aborted) throw signal.reason ?? error
  // Only non-abort body failures fall back to the status text.
}
if (signal.aborted) throw signal.reason
```

### 2. Re-check after awaits before mutating UI or replaying work

```typescript
try {
  const response = await fetch(url, { signal })
  if (signal.aborted || !form.isConnected) return
  // Update UI only while the operation and its target are still live.
} catch (error) {
  if (signal.aborted) return
  showFailure(error)
}
```

Timers and deferred callbacks need the same protection: clear them from the lifetime signal's abort handler, and still re-check `signal.aborted` inside the callback because a queued task may already be due.

### 3. Check the signal carried by the operation that actually ran

When a wrapper replaces or combines a signal, every layer that converts errors into responses, logs, or metrics must check the signal attached to its current operation/context. An outer framework guard may still hold the original client signal, so a late rejection against the wrapper can otherwise be reported as a failure after the request was already cancelled or answered.

```typescript
// Example: an error handler passed the current request context after a
// deadline middleware replaced context.request with a combined signal.
if (context.request.signal.aborted) throw error
```

### 4. Link side-effecting work to cancellation

For background or side-effecting work started behind an abortable call, link the caller's signal to the operation's cancellation API (`run.cancel()`, `AbortController.abort()`) and clear timers/listeners from the abort handler. Check between independent steps when the underlying API cannot accept a signal directly.

## When to Use

- Adding or reviewing `AbortSignal` handling around fetch, streaming bodies, database queries, framework error handlers, or UI controllers.
- Seeing spurious 499/500 logs, error toasts after navigation/unmount, stale UI resets, or late background work after cancellation.
- Wrapping a request or component signal with a timeout or combined signal.
