# Async Patterns and Environment Snapshots

Consolidated from: `async-void-return-type-race.md`, `async-guard-before-await.md`, `env-snapshot-vs-call-time.md`. Each section keeps the original app seams and traps; vendor API detail stays in the installed guides and package READMEs.

## Async Fire-and-Forget Return Type Race

**Source:** `async-void-return-type-race`  
**Extracted:** 2026-07-15  
**Context:** Any utility function that starts an async IIFE internally but returns `void` instead of `Promise<void>`, causing `await fn()` to resolve before the async work finishes.

### Problem

When a function starts async work via an immediately-invoked async function expression (IIFE) but returns `void`, callers that `await` it will resolve immediately — before the async work completes:

```typescript
// ❌ Bug: returns void, so await resolves instantly
function pipeStream(stream, controller, signal) {
  let reader
  ;(async () => {
    reader = stream.getReader()
    while (true) {
      let { done, value } = await reader.read()
      if (done) break
      controller.enqueue(value)
    }
    controller.close()
  })()

  return () => reader?.cancel() // cancel function, not a promise
}

// Caller thinks this waits for completion:
await pipeStream(output.fullStream, controller, signal)
// ❌ Resolves immediately — next line fires before stream is consumed
clearTimeout(timeout)  // removes timeout that was meant to protect the stream
logAudit(...)          // records audit before stream errors
```

This manifests as:
- Timeout/cleanup firing before the async work finishes
- Audit logs written before errors occur
- Resources freed while still in use

### Solution

Change the return type to `Promise<void>` and wrap the async IIFE in a `new Promise`:

```typescript
// ✅ Correct: returns Promise<void>, await actually waits
function pipeStream(stream, controller, signal): Promise<void> {
  let reader
  let closed = false

  function closeOnce() {
    if (closed) return
    closed = true
    try { controller.close() } catch { /* already closed */ }
  }

  return new Promise<void>((resolve) => {
    reader = stream.getReader()
    signal.addEventListener('abort', () => {
      reader?.cancel().catch(() => {})
      closeOnce()
      resolve()
    }, { once: true })

    ;(async () => {
      try {
        while (true) {
          let { done, value } = await reader!.read()
          if (done) break
          if (signal.aborted) { closeOnce(); resolve(); return }
          controller.enqueue(value)
        }
        closeOnce()
      } catch (err) {
        // handle error, still resolve to not leave caller hanging
        closeOnce()
      }
      resolve()
    })()
  })
}

// Caller now correctly awaits:
await pipeStream(output.fullStream, controller, signal)
// ✅ This actually waits — next line fires after stream is consumed
clearTimeout(timeout)
logAudit(...)
```

### How to detect this pattern

1. Function contains an async IIFE (`;(async () => { ... })()`)
2. Return type is `void` (or returns a cancel/cleanup function, not a promise)
3. Callers `await` the function
4. Any code after the `await` executes before the IIFE's async work finishes

### Fix checklist

- [ ] Change return type from `void` to `Promise<void>`
- [ ] Wrap the async IIFE body in `new Promise<void>((resolve) => { ... resolve() })`
- [ ] Ensure `resolve()` is called in ALL exit paths: normal completion, error, abort, early return
- [ ] Remove any cancel-function return (or move it inside the promise if still needed)
- [ ] Update ALL call sites — they may need `await` added if they weren't awaiting before

## Async Action Guard Claimed After `await`

**Source:** `async-guard-before-await`  
**Extracted:** 2026-09-27  
**Context:** A retriggerable async action handler (copy/submit/send button, form submit, queue drain) that checks an in-flight flag on entry but assigns it only after an `await`.

### Problem

A re-entrancy guard is checked at the top of the handler but set after an `await`:

```typescript
// ❌ Bug: a second trigger during the awaited flush passes the same guard
let copySelected = async () => {
  if (busy) return                        // second click also sees busy === false
  let ids = selectedIds()
  let flushed = await flushPendingSave()  // spans a real network round-trip
  if (!flushed) return
  busy = true                             // set too late
  try { await post('/copy', { ids }) } finally { busy = false }
}
```

A double-click (or double `submit`, Enter-repeat, or a retried request) during
`flushPendingSave()` passes the guard and issues a second write. The window exists
only when the awaited work performs I/O: if it is an already-settled promise the
continuation runs as a microtask before the next event and the bug does not
reproduce — which is why it appears only when a save/upload/flush is genuinely in
flight (`await fetch`, `await setTimeout`, a DB write).

Server-side preconditions do **not** dedupe it. The duplicate requests carry the
same valid `If-Match`/ETag because the first request does not change the
precondition resource, so both succeed and the side effect happens twice.

### Solution

Claim the guard synchronously, before the first `await`, and release it in
`finally` on every exit path:

```typescript
// ✅ Correct: guard claimed before the first await
let copySelected = async () => {
  if (busy) return
  // synchronous validation only; return early on invalid input
  if (!targetId || selectedIds().length === 0) return

  busy = true            // claimed synchronously
  update()               // render disabled/label state from `busy`
  try {
    let flushed = await flushPendingSave()
    if (!flushed) return
    await post('/copy', { targetId, ids: selectedIds() })
  } catch {
    /* surface error */
  } finally {
    busy = false
    update()
  }
}
```

Drive the control's `disabled`/label from the same flag so a click after the
first is a no-op even if the guard is bypassed, and reset the flag in `finally`
(success, validation, conflict, network error). If the write is not naturally
idempotent, also consider a server-side idempotency key.

### How to detect this pattern

1. The handler/action is triggered by a user gesture that can repeat (click, submit).
2. The first statement guards on a boolean: `if (busy|inFlight|pending|saving|submitting) return`.
3. That boolean is assigned `true` **after** an `await`.
4. The awaited work performs I/O, so the event loop can run a second trigger in the gap.

```
if (.*(busy|inFlight|pending|saving|submitting).*\breturn\b
```

### Fix checklist

- [ ] Move the flag assignment to before the first `await`
- [ ] Move all awaited work (flush/save/validate) inside the `try`
- [ ] Reset the flag in `finally`, not only on success
- [ ] Bind the control's disabled/label state to the same flag
- [ ] Confirm no other early `return` skips the reset (that is what `finally` is for)

## Env Values Snapshotted at Module Load vs Read at Call Time

**Source:** env-config centralization in a Node/TS app  
**Extracted:** 2026-10-06  
**Context:** Adding a central `config.ts` that exposes `process.env` values as typed constants, when tests (or request-time logic) override the variables at runtime.

### Problem

Centralizing env access tempts you to capture everything once at module load:

```ts
// config.ts
export const nodeEnv = z.enum(['development','test','production']).catch('development').parse(process.env.NODE_ENV)
export const isProduction = nodeEnv === 'production'
```

A value read at import time is frozen for the process, so any consumer that must observe a **runtime** change breaks:

```ts
// public-origin.ts
if (!isProduction) return requestOrigin          // load-time snapshot
throw new Error('No trusted public origin configured; ...')

// test
withEnv({ NODE_ENV: 'production' }, () => {
  assert.throws(() => getPublicOrigin('https://attacker.example'))  // FAILS
})
```

The failure is easy to misdiagnose because the constant is correct in production (where `NODE_ENV` never changes) — only a test or an in-process override exposes it. Code that read `process.env.NODE_ENV` at call time worked, so the refactor silently regressed it.

### Solution

Keep load-time constants for values genuinely fixed for the process, and expose a **call-time accessor** for anything that must observe runtime overrides:

```ts
// config.ts
export const isProduction = nodeEnv === 'production'   // deploy-time flag

/** NODE_ENV read at call time, for code that must observe runtime overrides. */
export function currentNodeEnv(): NodeEnv {
  return NODE_ENV.catch('development').parse(process.env.NODE_ENV)
}
export function isProductionEnv(): boolean {
  return currentNodeEnv() === 'production'
}
```

```ts
// public-origin.ts — safety-critical, decided per request
if (!isProductionEnv()) return requestOrigin
```

Use the same rule for string/number helpers: read on each call rather than exporting a `const` snapshot, so `withEnv(...)`-style tests keep working.

#### Browser environment reads

The same rule applies to browser state that can change while the module is
loaded: `matchMedia('(prefers-reduced-motion: reduce)')`, `navigator.*`, and
viewport width. A helper called at module scope freezes the first answer:

```ts
// Read at import: a live preference change never reaches the exit.
export function exit(config: ExitConfig): ExitConfig {
  return prefersReducedMotion() ? false : config
}
```

When a vendor mixin accepts a lazy config callback, read the environment there
instead of wrapping the config at module scope:

```ts
// animateExit((node) => config) evaluates when removal begins.
export function exit(config: StaticExitConfig): (node: Element) => StaticExitConfig {
  return () => (prefersReducedMotion() ? false : config)
}
```

**Test for laziness, not just the outcome.** Stubbing the environment *before*
the module is imported cannot distinguish an eager read from a lazy one — both
observe the stub. Install the stub after import, trigger the behavior, and
assert the lazy branch. To prove the test is meaningful, temporarily restore
the eager helper and confirm the test fails.

## When to Use

- You write a utility function that internally starts async work (`ReadableStream` consumption, event processing, etc.)
- The function currently returns `void` or returns a cleanup/cancel function
- Callers use `await fn()` expecting to wait for completion
- Specifically: SSE streaming pipes, WebSocket message processors, batch data transformers, any "pump" pattern where data flows through a stream
- A button/submit handler performs a create/copy/charge/send that is not idempotent and can be triggered twice.
- You see `if (busy) return` followed by an `await` before `busy = true`.
- Reviewing an async action: ask "what happens if this fires again while the awaited work is in flight?"
- A test overrides `process.env.X` (e.g. `NODE_ENV`, `PUBLIC_ORIGIN`) and a central-config refactor makes an assertion silently no-op.
- A module exports `const IS_PRODUCTION = process.env.NODE_ENV === 'production'` used in a request-time security branch.
- You are centralizing env access: snapshot genuinely fixed flags, but make anything overridable a function.
- A browser preference (`matchMedia`, `navigator`, viewport) is captured in a module-scope helper and must react to a live change, especially when a vendor mixin offers a lazy config callback.
- A test stubs an environment value before importing the module and would pass even if the helper still read it eagerly; stub after import and verify the eager version fails.
