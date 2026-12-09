# Runtime Boundaries and Refactors

Consolidated from: `array-spread-argument-limit.md`, `repeated-block-collapse-refactor.md`, `eventbus-bfs-async-generator.md`, `zod-vendor-boundary-leniency.md`. Each section keeps the original app seams and traps; vendor API detail stays in the installed guides and package READMEs.

## Array Spread Argument-Limit Overflow

**Source:** `js-array-spread-argument-limit`  
**Extracted:** 2026-07-31  
**Context:** A recursive directory walk (`result.push(...sub)`) threw `RangeError: Maximum call stack size exceeded` even though the directory tree was only 6 levels deep.

### Problem

Spreading an array into a call as separate arguments (`push(...arr)`, `Math.max(...arr)`, `fn(...arr)`, `arr2.push.apply(arr2, arr)`) throws `RangeError: Maximum call stack size exceeded` when the array exceeds the engine's argument-count limit (~65,535 in V8). The error message is misleading: it looks like a recursion-depth problem even on a shallow call tree. Recursive directory walks, list accumulation, and result merging silently hit this once data grows past the limit.

Example: a repo with 127k files; `collectEntries` doing `result.push(...sub)` overflowed from a depth-6 tree.

### Solution

Never spread potentially-large arrays. Push in a loop, or use `concat` (one array argument — no limit):

```ts
// BAD — RangeError when sub.length > ~65,535
result.push(...sub)

// GOOD
for (let entry of sub) {
  result.push(entry)
}

// also fine
result = result.concat(sub)
```

Other variants to avoid with large arrays:
- `Math.max(...arr)` / `Math.min(...arr)` → loop or `reduce`
- `fn(...args)` with unbounded `args` → loop or chunk
- `Promise.all(arr)` is fine (takes the array, no spread)

## Collapsing Repeated Multi-Line Blocks into One Composite Helper

**Source:** `repeated-block-collapse-refactor`  
**Extracted:** 2026-09-12  
**Context:** 43 copies of a six-line loader-override block (`offset: gridStateOffset(gridValues), sortColumn: …`) were spread across five Remix 3 route controllers. Replacing them with `...gridStateOverrides(gridValues)` removed 184 net lines.

### Problem

The duplicated unit is a *fragment of an object literal*, not a function call, so the usual tools mislead:

- `replace_all` only works where the text is byte-identical — variants (fewer keys, deeper indent, extra keys interleaved) silently survive it;
- hand-editing dozens of sites is error-prone, and a discovery grep truncated with `| head -20` undercounts (it hid 4 of 9 sites in a sibling refactor in the same session);
- the "mechanical" label is wrong wherever a variant *omitted* a key, because the composite helper supplies every key.

### Solution

1. **Inventory by shape, not by eye.** Walk each file and group consecutive matching lines by `(indent, key list)`:

   ```js
   const getterLine =
     /^(\s*)(offset|sortColumn|sortDirection|filter|period|status): gridState\w+\(gridValues\),$/
   // for each maximal run: key = [indent, keys.join(',')] → count
   ```

   43 sites turned out to be 9 shapes (2–3 per file). That decides the tool: a handful of `replace_all` edits per file, no script needed — and it surfaces which sites are *not* uniform.

2. **Collapse runs with a script once there are ~15+ sites.** Replace any maximal run of matching lines with one spread line at the run's indentation; never re-type the fragments by hand.

3. **Prune named imports from the rewritten text,** not from memory: keep an import only if `new RegExp('\\b' + name + '\\(').test(rewritten)` still matches. Keep the trailing `\(` so `gridStateFromForm` does not shadow `gridStateFromFormData`.

4. **Diff every variant shape before calling it mechanical.** A variant that omitted keys changes behavior once the composite supplies them:
   - 2 of 10 offerings branches omitted `status`, so they dropped an active status filter on re-render; the composite restores it — disclose that as a normalization, matching the other 8 branches.
   - For the reverse case, prove the extras are inert: `grep 'overrides?\?\.period\|overrides?\?\.status'` on the loaders that do not declare them. If they never read the key, passing it is harmless.

5. **Type the composite `| undefined`-friendly** (`offset: number | undefined`, …) so `exactOptionalPropertyTypes` accepts `{ ...composite() }` spread into narrower loader-override types. Properties arriving via a spread are not excess-property-checked — verify with `tsc`, don't assume.

6. **Verify in stages:** `tsc --noEmit` + lint + the affected controller tests + a new unit test for the composite, then the full suite before pushing.

## Typed Event Bus with Async Generator BFS

**Source:** `typescript-eventbus-bfs-async-generator`  
**Extracted:** 2026-07-26  
**Context:** Building an in-process event-driven pipeline where typed events flow through registered handlers, each handler emits zero or more downstream events, and the pipeline is consumed as an async iterable for SSE streaming (or similar).

### Problem

When building an event-driven pipeline with TypeScript, you need:

1. **Type safety** — Each event has a shape. Handlers should know what they receive.
2. **Breadth-first processing** — Events emitted by handlers should be processed in FIFO order, not recursively stacked.
3. **Cycle protection** — A handler that emits an event of the same type it listens for creates an infinite loop (e.g., a `message` handler that emits `message` events).
4. **Consumable as a stream** — The pipeline should be consumable as an async iterable so the caller can yield each event to SSE (or log, or forward) as it happens.

Using a simple recursive call chain (handler calls handler directly) causes stack overflow on deep chains and doesn't yield intermediate events to the consumer.

### Solution

Use an `EventBus` class with a typed discriminated union for events, a `Map` of registrations, and an async generator that processes events breadth-first from a queue. Add a `maxDepth` guard to abort if the queue grows beyond a reasonable limit.

```typescript
// Step 1: Define the event types as a discriminated union
export type AppEvent =
  | { type: 'request.received'; message: string }
  | { type: 'request.validated'; message: string }
  | { type: 'intent.classified'; intent: string; params: Record<string, unknown> }
  | { type: 'navigate'; href: string; target: string }
  | { type: 'message'; text: string }

// Step 2: Handler interface — subscribes to ONE event type
export type EventHandler = {
  name: string
  eventType: AppEvent['type']
  handle(event: AppEvent, emit: (e: AppEvent) => void): Promise<void> | void
}

// Step 3: EventBus with BFS and depth limit
export class EventBus {
  #handlers = new Map<string, EventHandler[]>()

  register(handler: EventHandler): void {
    let existing = this.#handlers.get(handler.eventType) || []
    existing.push(handler)
    this.#handlers.set(handler.eventType, existing)
  }

  async *run(initialEvent: AppEvent, maxDepth = 100): AsyncGenerator<AppEvent> {
    let queue: AppEvent[] = [initialEvent]
    let depth = 0

    while (queue.length > 0 && depth < maxDepth) {
      let event = queue.shift()!
      yield event

      let handlers = this.#handlers.get(event.type) || []
      for (let handler of handlers) {
        let emitted: AppEvent[] = []
        await handler.handle(event, (e) => void emitted.push(e))
        queue.push(...emitted)
      }
      depth++
    }

    if (depth >= maxDepth) {
      console.warn('[EventBus] max depth reached — possible cycle')
    }
  }
}
```

#### Key mechanics

| Concern | How it's handled |
|---------|-----------------|
| **Type safety** | Discriminated union `AppEvent` — each handler casts its input (or use generic `EventHandler<T>` for stricter typing) |
| **BFS order** | A `queue` array. `shift()` the next event, `push()` emitted events to the back |
| **Cycle detection** | `maxDepth` guard — if depth exceeds the limit, log a warning and stop. Prevents infinite loops from self-referencing handlers |
| **Async consumption** | The generator yields each event. The consumer can `for await (let event of bus.run(initialEvent))` and do whatever it needs (SSE, logging, etc.) |
| **No shared state** | The `emit` callback creates a closure over a local `emitted` array. Each handler invocation gets its own array |

#### Common pitfalls

**Handler casts.** Because `EventHandler.handle` receives `AppEvent` (the full union), each handler casts its input to a narrower type:

```typescript
export const validateHandler: EventHandler = {
  name: 'validate',
  eventType: 'request.received',
  async handle(event, emit) {
    let e = event as AppEvent & { type: 'request.received' }
    // e is now typed with the correct shape
    if (!e.message.trim()) {
      emit({ type: 'request.invalid', error: 'Message is required' })
    }
  },
}
```

For stricter typing, parameterize `EventHandler`:

```typescript
export type EventHandler<T extends AppEvent = AppEvent> = {
  name: string
  eventType: T['type']
  handle(event: T, emit: (e: AppEvent) => void): Promise<void> | void
}
```

Then handlers use the specific variant without casting:

```typescript
export const validateHandler: EventHandler<AppEvent & { type: 'request.received' }> = {
  name: 'validate',
  eventType: 'request.received',
  handle(event, emit) {
    // event is typed as AppEvent narrowed to 'request.received'
  },
}
```

**Race condition with outer signal.** When the consumer needs to abort (e.g., HTTP request cancelled), pass an `AbortSignal` into the `run()` method:

```typescript
async *run(initialEvent: AppEvent, signal?: AbortSignal, maxDepth = 100) {
  let queue: AppEvent[] = [initialEvent]
  let depth = 0
  while (queue.length > 0 && depth < maxDepth) {
    let event = queue.shift()!
    yield event
    if (signal?.aborted) break
    // ... process handlers
  }
}
```

**Controlling handler order.** Registration order determines processing order. If handler A must run before handler B, register A first. Make the registration function the single source of truth for flow:

```typescript
export function registerHandlers(bus: EventBus): void {
  bus.register(validateHandler)
  bus.register(classifyHandler)
  bus.register(dispatchHandler)
}
```

### When NOT to Use

- You need persistence, replay, or message delivery guarantees — use a real message queue (RabbitMQ, Kafka, SQS)
- The pipeline is strictly linear with no branching — a simple function chain is simpler
- You need distributed processing across services — this is an in-process pattern only

## Lenient zod Schemas at Vendor Boundaries

**Source:** `zod-vendor-boundary-leniency`  
**Extracted:** 2026-10-07  
**Context:** zod v4 validating a vendor stream/JSON payload where absent fields may be `null` and a failed parse is handled by skipping the item (Mastra stream chunks in `app/utils/agent-sse.ts`).

### Problem

Two independent traps turn a validation boundary into silent data loss:

1. **`.optional()` rejects `null`.** Vendors commonly serialize "absent" as `null` (Mastra sends `suspendPayload.options: null`), not `undefined`. `z.object({ options: z.array(...).optional() })` fails the whole object; if the nested value is itself wrapped in `.catch(undefined)`, the entire field silently becomes `undefined` and the consumer never sees the question/suspension.
2. **One bad field fails the whole `safeParse`.** When the caller handles `!success` by `continue`/skip, a single unexpected nested type drops the whole event — including terminal events (`finish`, suspension) whose loss ends a turn with no error.

### Solution

- Model "absent" as `.nullish()`, not `.optional()`, for any field the vendor may send as `null` — including nested objects and their fields.
- Add `.catch(undefined)` to each leaf/nested schema so an unexpected type degrades to `undefined` instead of failing; let only the envelope discriminator (`type: z.string()`) be able to fail the parse.
- Reads of a `.catch(undefined)` field are `T | undefined`, so the `as` casts disappear too (this removed ~13 of them).

```ts
const suspensionPayloadSchema = z.object({
  question: z.string().nullish().catch(undefined),
  options: z.array(chatOptionSchema).nullish().catch(undefined),
  selectionMode: z.string().nullish().catch(undefined),
})

const agentChunkSchema = z.object({
  type: z.string(),
  payload: agentChunkPayloadSchema.nullish().catch(undefined),
  textDelta: z.string().optional().catch(undefined),
})
```

- Test with the vendor's real "absent" encoding (`null`), not just a missing key. A fixture with `options: null` is what exposed the bug after a hand-written guard had passed.
- If a parse failure means "skip this item", assert that skipping cannot drop a terminal event; prefer lenient decoding over strict rejection at a firehose boundary.

## When to Use

- Recursive file/directory tree walks that accumulate results
- Building large lists with `push(...items)` / `apply`
- Any "Maximum call stack size exceeded" on a shallow call tree — suspect spread/apply argument limits before chasing recursion depth
- The same multi-line object-literal fragment appears at many call sites and one composite helper + spread would replace it.
- Choosing between `replace_all`, a scripted rewrite, and hand edits for a repetitive refactor.
- A supposedly mechanical bulk refactor has variant shapes that need a per-shape semantic diff.
- Pruning named imports after deleting their call sites.
- Building an in-process event pipeline where events flow through typed handlers
- You need to yield each event to an external consumer (SSE, WebSocket, log stream)
- The pipeline has branching (handler emits multiple event types, each routed to different downstream handlers)
- You want cycle-safe processing with a depth limit
- zod-parsing a third-party stream/HTTP/webhook payload whose shape varies by event type.
- A `safeParse`/`parse` failure is handled by skipping, filtering, or defaulting rather than surfacing an error.
- Vendor fixtures use `null` for absent fields, or a previously passing test starts losing events after a schema is added.
