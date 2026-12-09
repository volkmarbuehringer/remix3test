# Testable Imports and Vendor Adapters

Consolidated from: `mutable-executor-setter-testable-imports.md`, `vendor-validator-cast-audit.md`, `guarded-structural-adapter.md`. Each section keeps the original app seams and traps; vendor API detail stays in the installed guides and package READMEs.

## Mutable Executor Setter for Testable ES Module Imports

**Source:** `mutable-executor-setter-testable-imports`  
**Extracted:** 2026-07-27  
**Context:** Testing code that imports functions from another module and captures them in closures or maps at module-evaluation time. Without a mocking framework (jest.mock, vi.mock), these captured references cannot be replaced in tests.

### Problem

When a module imports functions at the top level and captures them in closures or lookup maps:

```ts
import { executeCancelUserWorkflow } from './workflow-executor.ts'

const EXECUTORS = {
  cancel: async (input) => {
    let r = await executeCancelUserWorkflow(input) // captured at module eval
    return { success: r.success }
  },
}
```

The function reference `executeCancelUserWorkflow` is captured in the closure when the module evaluates. Tests cannot replace it because:

1. ES module namespaces are frozen — you can't reassign named exports
2. `mock.method(namespace, 'fn', mock)` only works with namespace imports (`import * as`)
3. The reference is already captured — even if you replace the export, the closure still points to the original

### Solution

Store the mutable reference in a module-level variable and export a setter function:

```ts
// production.ts
type Executor = (input: Input) => Promise<Result>
let _executors: Record<string, Executor> = {}

export function __setExecutors(m: Record<string, Executor>): void {
  _executors = m
}

async function initExecutors(): Promise<void> {
  let { fn1, fn2 } = await import('./workflow-executor.ts')
  _executors = { a: fn1, b: fn2 }
}
initExecutors()

// handler reads from _executors, not from a closure
function handle(intent: string, input: Input) {
  let executor = _executors[intent]
  if (!executor) return { error: 'Unknown' }
  return executor(input)
}
```

In tests:

```ts
import { handler, __setExecutors } from './production.ts'

it('calls the right executor', () => {
  let captured = null
  __setExecutors({
    cancel: async (input) => {
      captured = input
      return { success: true }
    },
  })

  let result = handler('cancel', { id: 42 })

  assert.equal(result.success, true)
  assert.equal(captured.id, 42)
})
```

#### Race condition prevention

If `initExecutors()` is async (calls `await import(...)`), there's a race between the async init resolving and `__setExecutors` being called. Guard with a flag:

```ts
let _ready = false

export function __setExecutors(m) {
  _executors = m
  _ready = true  // prevent initExecutors from overwriting
}

async function initExecutors() {
  if (_ready) return
  let mod = await import('./workflow-executor.ts')
  if (_ready) return
  _executors = { ... }
  _ready = true
}
initExecutors()
```

#### Apply the seam to every call site

A mutable+setter seam only replaces the dependency for code paths that read through it. If any handler reaches for the real dependency directly, that handler silently runs the real thing in tests — the test sets the mock but gets unmocked behavior, surfacing as confusing SSE-event or output mismatches.

Remix 3 + Mastra example — a route controller exposes a test seam (`_testAgent` + `__setTestAgent`), the `action` handler resolves through it, but the `toolDecision` / `answer` handlers call `mastra.getAgent('supportAgent')` directly. Tests set `__setTestAgent(mock)`; the `action` tests pass but the approval-flow tests run the real agent (or error). Fix: route every handler through one helper:

```ts
function resolveAgent(): TestAgent {
  return process.env.NODE_ENV === 'test' && _testAgent
    ? _testAgent
    : mastra.getAgent('supportAgent')
}
```

Use it in every handler. Diagnostic: if a test sets `__setTestAgent(...)` but the response shows real-agent output (or no mock events), a call site is bypassing the seam — grep the controller for direct `mastra.getAgent(...)` references.

TS wrinkle: methods that exist only in production (e.g. `approveToolCallGenerate`, `declineToolCallGenerate`) are marked optional (`?`) on the test-agent interface, so calling them on the seam-returned agent needs a non-null assertion (`agent.approveToolCallGenerate!(...)`). Safe, because the approve/decline route guarantees the real agent — and its approval-flow mocks — provide those methods.

## Adopting a Validating Vendor Helper: Audit Cast Boundaries First

**Source:** `vendor-validator-cast-audit`  
**Extracted:** 2026-09-12  
**Context:** Replaced a hand-rolled `direction === 'desc' ? 'DESC' : 'ASC'` with the vendor `compileOrderByDirection()` (`remix/data-table/sql-helpers`), which throws on anything that is not `asc`/`desc`. One app-level boundary adapter asserted the type instead of validating it, so four admin controllers could turn a tampered hidden form field into a 500.

### Problem

A local coercion and a vendor validator are not equivalent for invalid input:

- hand-rolled: `x === 'desc' ? 'DESC' : 'ASC'` → invalid input silently becomes a default
- vendor: `compileOrderByDirection(x)` → `TypeError: Invalid order by direction: expected "asc" or "desc"`

When a caller's argument type comes from an unchecked cast (`as 'asc' | 'desc'`) rather than a runtime parse, the swap converts graceful degradation into an uncaught throw. In the source case a hidden, client-supplied grid-state field (`_order`) reached the appointment/offering list queries on four controllers' re-render paths, so `POST` with `_order=bogus` plus any re-render trigger (field error, rate limit, constraint collision) returned a 500 where the action used to re-render its validation errors.

### Solution

1. **Read the vendor helper before swapping.** Does it validate, throw, normalize case, or accept `unknown`? `compileOrderByDirection(direction: unknown)` is case-insensitive and throws on anything else — that is a behavior change, not a rename.
2. **Enumerate call sites by count, not by eye.** Run `grep -rn "<oldPattern>" app | wc -l` first, then work the list; a discovery grep truncated with `| head -20` hid 4 of 9 sites in the source case. Re-grep after editing and require zero matches.
3. **Classify each argument's provenance:**
   - parsed/whitelisted — `parseSort(url, { allowedColumns })`, `raw._order === 'asc' ? 'asc' : 'desc'` → safe; the throwing branch is unreachable
   - `as`-cast boundary — `return (state.order as 'asc' | 'desc') || undefined` → **patch the boundary before swapping**
4. **Fix the boundary once, not every call site.** A whitelist at the adapter keeps the previous runtime behavior for invalid input and makes the type honest:

   ```ts
   export function gridStateDirection(state: GridState): 'asc' | 'desc' | undefined {
     return state.order === 'asc' || state.order === 'desc' ? state.order : undefined
   }
   ```

5. **Add a regression test that fails without the fix**, driven through the real entry point (a tampered hidden field on a POST that re-renders), and prove it by stashing the fix:
   - without: `Invalid order by direction … at compileOrderByDirection → listAppointments → loadAppointmentPageData`
   - with: 200 re-render of the validation panel

### What the swap does and doesn't save

Adopting a vendor helper **relocates** code, it does not delete it: N inline expressions become N calls
plus one import per file, so a "replace the ternary with the vendor helper" diff is usually *net
positive* in lines. In the source case the swap was +13 lines across 8 files (8 imports + 6 hoists
into `let orderDir` + 8 calls, minus 9 ternaries) while the implementation count went 9 → 1.

- Measure **implementations deduplicated**, not lines: 9 copies of a rule → 1 upstream rule.
- If fewer lines is the actual goal, the win is app-level pass-through duplication, not the vendor
  call. After the swap, 43 repeated six-line override blocks collapsed into one
  `gridStateOverrides()` composite (≈ −184 lines) — a separate refactor
  (see `references/typescript-gotchas/runtime-and-boundaries.md`).
- Nothing shrinks at runtime either: type-level casts (`as 'asc' | 'desc'`) cost zero bytes, so
  removing one is not a size change.

## Guarded Structural Adapter for Vendor Types

**Source:** `guarded-structural-adapter`  
**Extracted:** 2026-10-07  
**Context:** Bridging a vendor class to a minimal app-owned interface in `app/utils/mastra-memory.ts` and `app/utils/agent-chat-durable.ts`. Callers repeated `as unknown as AgentHandle` in 8 places because `Agent`/`DurableAgent` are not structurally assignable to the app's minimal interface.

### Problem

A minimal structural interface (`{ getMemory(): Promise<unknown> }`) documents the methods the app actually calls, but the vendor class does not satisfy it: function parameters are checked **contravariantly**, so a class method with narrower option params is not assignable to the interface's wider method, and TS refuses. The workaround becomes `value as unknown as Interface` repeated at every call site, which:

- silently succeeds even when the value is `undefined` or lacks the method,
- buries the one real boundary among many lookalike casts,
- makes the interface hard to change (every call site must be found first).

### Solution

Export **one** adapter whose parameter is `unknown`, runtime-checks the members the app calls, and returns the interface:

```ts
export function toAgentHandle(agent: unknown): AgentHandle {
  if (
    typeof agent === 'object' &&
    agent !== null &&
    typeof (agent as { getMemory?: unknown }).getMemory === 'function'
  ) {
    return agent as AgentHandle
  }
  throw new Error('Agent does not expose getMemory(); cannot read chat memory.')
}
```

Callers become `toAgentHandle(resolveAgent())` — no double cast, and a bad value fails loudly at the boundary instead of as `undefined is not a function` deeper in.

- Check the methods the consumer actually calls, not the whole vendor surface; one `typeof x.fn === 'function'` per method is enough.
- Keep the single `as Interface` inside the adapter, after the guard; that is the one deliberate cast.
- Name the adapter after the interface (`toAgentHandle`, `toDurableChatAgent`) and colocate it with the interface.
- For a value that may legitimately be absent, prefer a resolver that returns the interface or throws a named error over a nullable return.

## When to Use

- Testing modules that import and capture external function references
- Test frameworks that don't support `jest.mock` / `vi.mock` (e.g. `remix/test`, `bun:test` without mocks, Node `node:test`)
- Keeping production code clean while enabling testability without DI frameworks
- Module-level async initialization that tests need to bypass
- Swapping a hand-rolled coercion for a vendor helper that throws on invalid input.
- A dependency update introduces runtime validation where the old code coerced silently.
- Reviewing a diff that replaces `x === 'a' ? A : B` with a vendor `compile*` / `parse*` / `assert*` call.
- Auditing which callers feed a newly-validating function from an `as` cast rather than a parse.
- The same `x as unknown as VendorInterface` appears at 3+ call sites.
- Casting a vendor class/SDK value into a minimal app-owned structural interface.
- A type error says the vendor type is not assignable to your interface even though the members look present (suspect contravariant method params).
- A test double and the real vendor value both flow through the same call path.
