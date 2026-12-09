# Type System Gotchas

Consolidated from: `ts7-order-sensitive-type-relations.md`, `ts-typeof-import-module-namespace.md`, `exact-optional-property-types.md`, `let-narrowing-and-any-opts.md`. Each section keeps the original app seams and traps; vendor API detail stays in the installed guides and package READMEs.

## TypeScript 7 Order-Sensitive Type Relations

**Source:** `ts7-order-sensitive-type-relations`  
**Extracted:** 2026-08-14  
**Context:** A TypeScript 7.x (native/Go compiler, e.g. 7.0.2) project where identical code typechecks in some files but errors in others, or a dependency pin bump (even with byte-identical `.d.ts`) flips previously-passing expressions to `TS2322`/`TS2345`.

### Problem
The native TS7 compiler evaluates deeply recursive coinductive type relations (e.g. `MixinDescriptor` → `MixinRuntimeType` → `MixinReturn` → `MixInput` → `MixinDescriptor`). The pass/fail outcome of these assignability checks is **order-sensitive**: it depends on internal relation-cache priming, which is influenced by module IDs (file paths, package commit-hash directory names) and the import graph.

Symptoms:
- Byte-identical copies of the same file: one compiles clean, the other errors.
- A dependency pin bump whose `*.d.ts` are byte-identical still adds/removes errors.
- A minimal repro of the failing expression fails even in isolation under BOTH the old and new dependency states — so the packages are not the cause.
- `MixinDescriptor<Element, [styles], ...>` is rejected where `MixinDescriptor<HTMLButtonElement, any, ...>` is expected in one file, but the same comparison passes in another (symmetric hosts: `css()` on `<div>` passes while the same `css()` on `<button>` errors).

### Solution
1. **Prove the type inputs are identical** before blaming the update:
   - Same TypeScript version, tsconfig, app code, and lockfile (all non-remix deps identical) — confirm via lockfile diff.
   - Diff every package's `.d.ts` old vs new: `diff -rq oldX newX | grep "\.d\.ts"` (a regex/glob loop over package dirs can silently miss diffs — verify with a known-different file).
   - package.json `version` strings are **not** part of type identity: bumping/reverting them changes nothing. Ignore version diffs.
   - Only runtime `.js`/`.js.map`/`src/` and `package.json` version differing ⇒ the type-checking inputs are identical ⇒ the error is compiler ordering, not a real type change.
2. **Isolate with a minimal repro** that resolves the real packages (symlink the project's `node_modules`), run under both dependency states, and confirm the isolated behavior is identical.
3. **Fix by making the comparison hit the identity fast-path.** Cast the value to the **exact** structurally-recursive target type (`args = any`, exact `node`) so the check becomes trivial instead of recursive:

```ts
import type { MixinDescriptor, ElementProps } from 'remix/component'

type ButtonStyle = MixinDescriptor<HTMLButtonElement, any, ElementProps>

function buttonStyle(style: CSSMixinDescriptor): ButtonStyle {
  return style as unknown as ButtonStyle
}
```

A plain `as` may trip the same fragile check; use `as unknown as`. After casting, the expression matches the host's expected type exactly and passes deterministically, independent of module ordering.

## TypeScript: Module Type via `import type * as` (not `typeof import()`)

**Source:** `ts-typeof-import-module-namespace`  
**Extracted:** 2026-08-14  
**Context:** Any TS file where a linter (oxlint `consistent-type-imports`) rejects `typeof import('…')` type annotations, or where you need the type of a module you load dynamically.

### Problem

Two adjacent footguns when referencing a module's type:

1. **oxlint rule `consistent-type-imports` errors** on inline `import()` type annotations:
   `type T = typeof import('./module.ts')` → "`import()` type annotations are forbidden."
2. **If you "fix" it with `import type * as M` and then write `let x: M | undefined`, tsc fails**
   with `TS2709: Cannot use namespace 'M' as a type.` A `import type * as` binding is a
   *namespace*, and a namespace is not itself a type annotation.

### Solution

Type-only namespace import + `typeof` on the namespace to get the module value type:

```typescript
import type * as AppModule from '../app/db.ts'

let appModule: typeof AppModule | undefined
```

- `import type * as` satisfies `consistent-type-imports` (no `import()` annotation).
- `typeof AppModule` (the namespace → module type) is the correct annotation, not `AppModule`.
- `import type` is **erased at runtime** — the module is NOT evaluated. Keep a separate dynamic
  `await import('../app/db.ts')` for the actual load, and put it *after* any env/module
  preconditions are set (e.g. `process.env.DATABASE_URL` in a test globalSetup) so the module
  evaluates with the right environment. Do not "simplify" the static import to a value
  `import * as` to get runtime loading — that would evaluate the module too early.

## Enabling exactOptionalPropertyTypes Without Breakage

**Source:** `exact-optional-property-types-migration`  
**Extracted:** 2026-09-04  
**Context:** Migrating a TypeScript codebase to the `exactOptionalPropertyTypes` compiler flag (part of a stricter-TS adoption).

### Problem

`exactOptionalPropertyTypes` changes optional-property assignability so `{ x: T | undefined }` is NO LONGER assignable to `{ x?: T }`. Enabling it typically produces hundreds of errors:

```
error TS2379: Argument of type '{ offset: number; filter: string | undefined; ... }'
  is not assignable to parameter of type '{ offset: number; filter?: string; ... }'
  with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types
  of the target's properties.
```

Common codes: TS2379 (argument not assignable), TS2375 (object not assignable to a named type/component props), TS2345, TS2322, TS2412 (interface/class property override), TS2769 (overload).

### Solution — read-side-neutral widening

The key insight: widening `x?: T` to `x?: T | undefined` is **read-side-neutral**. Reading an optional property already yields `T | undefined`, so widening only loosens what is *assignable on the write side*; it never changes what *readers receive*. Therefore it is behavior-safe and cannot break existing consumers.

**Primary fix — target type is app-owned:** widen the target optional property.

```ts
// before
type Opts = { offset: number; filter?: string; pageSize: number }
// after
type Opts = { offset: number; filter?: string | undefined; pageSize: number }
```

For component prop interfaces (e.g. `XxxPageProps { filter?: string }`), widen the interface — one edit fixes every call site.

**Vendor / third-party target (cannot edit the type):** fix at the call site by only including the property when defined. Use `!== undefined`, NOT truthiness (an empty string or `0` is falsy but must still be passed).

```ts
return { offset, pageSize, ...(filter !== undefined ? { filter } : {}) }
```

**TS2412 (property override):** widen the overridden property to `| undefined`.
**TS2769 (overload):** add/adjust an overload (or widen the param) to accept `| undefined`.

The compiler's own text suggests this: "Consider adding 'undefined' to the types of the target's properties."

### Pitfall: a derived boolean does not narrow

Guarding a branch with a separately-declared boolean does **not** narrow the source variable, so a correct runtime guard can still fail TS2375:

```tsx
// ✗ canGoBack is a `let` boolean; backHref stays string | undefined at the href
let canGoBack = isDone && backHref != null
{canGoBack ? <a href={backHref}>…</a> : <span>…</span>}

// ✓ inline the guard: the true branch narrows backHref to string
{isDone && backHref != null ? <a href={backHref}>…</a> : <span>…</span>}
```

Widening the target is not the fix here: an accessible-anchor union such as `{ href: string } | { href?: never }` genuinely requires `href` whenever the element renders, so narrow (or restructure) instead of widening.

### Pitfall: vendor-assignability boundaries

If the target you'd widen is actually the app-typed parameter of a method a vendor object must be assignable to (e.g. an adapter interface the real Mastra `Agent` implements), do NOT change a method's `opts?: any` to `opts?: Record<string, unknown>` or `unknown`. Function params are contravariant: a vendor method accepting a narrower options type stops being assignable to `(opts?: Record<string, unknown>)`. Only `any` (or the exact vendor type) survives — keep `any` with a justified `// eslint-disable-next-line @typescript-eslint/no-explicit-any`.

## Captured `let` narrowing under `prefer-let-locals`, and the `any`-opts trap

**Extracted:** 2026-10-07 · **Pinned to:** TypeScript 7.0.2, this repo's `remix-style/prefer-let-locals` oxlint rule

### Symptom

A value guarded in the outer scope is still `T | undefined` inside a nested function, so the code carries `x!`:

```ts
function init() {
  let input = form.querySelector<HTMLInputElement>('[data-file-input]')
  if (!input) return
  function onChange() {
    input.files // TS18047: 'input' is possibly 'null'  -> forces input!.files
  }
}
```

### Rule

TypeScript's control-flow narrowing is **not preserved for a captured `let`/`var` inside a hoisted `function` declaration**, even when the variable is never reassigned. It **is** preserved inside an arrow / function expression when the `let` is never reassigned after the narrowing point.

- This repo reserves `const` for module scope (`remix-style/prefer-let-locals` rewrites local `const` to `let`; `prefer-const-module-scope` is the inverse). So "just use `const`" is not available locally.
- Consequence: the `!` clusters in `app/actions/admin/public/admin-uploads-*.tsx` are *forced* by the style rule + hoisted `function` declarations. They are not removable by adding a guard.

Minimal probe (compile with `tsc --ignoreConfig --noEmit --strict`):

```ts
function f(opts: { runId?: string }) {
  let runId = opts.runId
  if (!runId) return
  let confirmed = runId          // fresh let, never reassigned
  let arrow = () => { let s: string = confirmed }   // OK
  function decl() { let s: string = confirmed }     // error
}
```

### Fixes

- **Closure passed inline (arrow)** — bind a fresh, never-reassigned `let` immediately after the guard and use it inside the closure. This removed 8 `runId!` assertions in `app/utils/agent-chat.ts` with no cast and no lint suppression.
- **Hoisted `function` declaration** — either keep the `!`, pass the narrowed value as a parameter, or convert the helper to an arrow assigned to a `let` (watch ordering; arrows are not hoisted). Do **not** introduce a local `const` — `npm run lint` fails.

### The `any`-opts trap

Replacing a load-bearing `opts?: any` with `opts?: unknown` in a hand-rolled structural interface (`TestAgent` in `app/actions/mastra/shared-agent.ts`) fails to typecheck: function parameters are checked **contravariantly**, and neither the vendor `Agent`'s concrete options type nor the test doubles' narrower types are assignable to `unknown`. `any` is effectively the only type both sides satisfy. Either keep `any` with the documented `eslint-disable`, or introduce an app-owned adapter interface and cast once at the boundary — do not "fix" it to `unknown`.

The same contravariance explains why vendor classes get bridged with `as unknown as`: a structural minimal interface cannot be assigned from a class whose method params are narrower, even when every method the app calls matches.

## When to Use

- `TS2322`/`TS2345` involving a recursive/conditional/derived type appears in some files but not others with identical code.
- A dependency bump — even a type-identical one — adds or removes such errors.
- The compiler is TypeScript 7.x (native; API lives at `typescript/unstable/sync`; plain `require('typescript')` returns only a version shim).
- A lint failure says `import()` type annotations are forbidden (oxlint `consistent-type-imports`)
- You need a module's type for a variable/param but load it dynamically (`await import()`)
- You hit `TS2709: Cannot use namespace 'X' as a type`
- Enabling `exactOptionalPropertyTypes` and seeing the codes above.
- An object literal or return value passes `X | undefined` into a target whose prop is `X?`.
- A grid/query "filter" (`URLSearchParams.get(...)` → `string | null`) flows into an optional `filter?: string`.
