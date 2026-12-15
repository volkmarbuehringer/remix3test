# Controllers, Context, and Headers

Consolidated from: `controller-routing-and-types.md`, `context-keys-and-dependency-flow.md`, `headers.md`. Each section keeps the original app seams and traps; vendor API detail stays in the installed guides and package READMEs.

## Controller Routing and Types

### What This Covers

Choosing the right controller form and keeping the handler `context` typed. Read this when the task involves:

- `createController` vs `createAction` and the matching router call
- `form()` routes (virtual `index` + `action` sub-routes)
- Explicit generics on `createController()` when passing `context.auth` to a typed helper
- Typing helper params with `Pick<AppContext, ...>` instead of the whole `AppContext`

For typed context keys and dependency flow, see `controllers-and-context.md`. For consolidating controllers, see `controller-refactors.md`.

### createController Requires a RouteMap, Not a Single Route

Using `createController()` on a route defined with `post()`, `get()`, `put()`, or `del()` produces a TypeScript type error because these create a single `Route`, not a `RouteMap`:

```
error TS2345: Argument of type 'Route<"POST", "/auth/logout">' is not assignable to parameter of type 'RouteMap<string>'.
```

Similarly, `router.map()` rejects the resulting `Controller`:

```
error TS2345: Argument of type 'Controller<...>' is not assignable to parameter of type 'Action<Route<"POST", "/auth/logout">, ...>'.
```

#### Solution

Single-method routes need `createAction` (not `createController`) and `router.post()`/`router.get()` (not `router.map()`). Pass the Route object directly — `.href()` is unnecessary because verb methods accept Route objects natively:

```ts
export const authLogout = createAction(routes.auth.logout, () => { ... })
router.post(routes.auth.logout, authLogout) // Route object directly; no .href()
```

Reference: `app/actions/auth/controller.tsx:655` (`authLogout`), wired in `app/router.ts`.

#### Complementary Pattern: `form()` Routes Need `createController`

The reverse situation also occurs. `createAction()` on a route defined with `form()` produces a different error:

```
error TS2344: Type '{ index: Route<"GET", "...">; action: Route<"POST", "...">; }'
does not satisfy the constraint 'ActionRoute'.
```

`form()` creates a virtual route map with `index` (GET) and `action` (POST) sub-routes, but `createAction` expects a single `Route` object.

**Fix:** `form()` creates `{ index, action }`; use `createController` with `actions.index`/`actions.action` and `router.map()`. Reference: `app/routes.ts:58` (`login: form('login')`) and the auth controller's form actions.

#### Quick reference

| Route type                             | Controller                                              | Router call                             |
| -------------------------------------- | ------------------------------------------------------- | --------------------------------------- |
| `get()` / `post()` / `put()` / `del()` | `createAction` (single handler)                         | `router.get()` / `router.post()` / etc. |
| `form()`                               | `createController` (`actions.index` + `actions.action`) | `router.map()`                          |

### Explicit Generics Required on createController() with Typed Helpers

After configuring `RouterTypes.context` to resolve to `AppContext` (making explicit generics on `createController()` redundant), removing the generic from files that pass `context.auth` to a typed helper function produces a TypeScript error:

```
error TS2345: Argument of type 'GoodAuth<unknown>' is not assignable
to parameter of type 'AuthState<User> | undefined'
```

This happens because removing the generic causes `context.auth` to resolve as `GoodAuth<unknown>` instead of `GoodAuth<User>`. The `User` type parameter doesn't propagate through `MiddlewareContext` folding — only the top-level context type is fixed by `DefaultContext`.

**Keep the explicit generic on `createController()`** in any file that passes `context.auth` to a helper function expecting `AuthState<User>`:

```ts
// ❌ context.auth becomes GoodAuth<unknown>
export default createController(routes.admin.users, { ... })

// ✅ explicit generic preserves the User type
export default createController<typeof routes.admin.users, AppContext>(routes.admin.users, { ... })
```

Reference: the app uses the global fix at `app/middleware/auth.ts:105` (`requireAuthenticatedUser<User>()`), so no per-controller generics remain for the auth case.

**Alternative: fix the source, not the call site.** If `requireAuth()` wraps `requireAuthenticatedUser` without a type argument, the identity type defaults to `unknown` and every gated controller sees `GoodAuth<unknown>`. Pass the identity type through the app's own wrapper once:

```typescript
// app/middleware/auth.ts — global fix, no per-controller generics needed
return requireAuthenticatedUser<User>({ ... })   // <-- the fix
```

This makes `context.auth` resolve to `GoodAuth<User>` in every controller using `requireAuth()`, removing the need for explicit `createController<typeof routes.x, AppContext>` generics for the auth case. Verified in the type-safe-controller-context change: after this fix, 16 redundant `context.auth as { identity: User }` casts in `appointment/controller.tsx` and 4 in `appointments-new/controller.tsx` were deleted. The explicit-generic approach above remains valid when other middleware-provided properties need typing and no wrapper owns the type.

Use when removing explicit `<typeof routes.x, AppContext>` generics, when the controller passes `context.auth` (or other middleware-provided typed properties) to a helper with a specific type parameter, or when inline `context.auth` usage works but helper calls break (only helper function calls need the generic).

### Whole `AppContext` Not Assignable from Handler Contexts — Use `Pick` Slices

Typing a helper parameter as the whole `context: AppContext` and passing the `createController` handler's `context` fails even though every property matches:

```
error TS2345: Argument of type 'RequestContextWithEntries<{}, [...]>' is not
assignable to parameter of type 'RequestContext<{}, [...]>'.
  The types returned by 'get(...)' are incompatible between these types.
    Type 'GoodAuth<{...User...}>' is not assignable to type
    '(data: unknown, init?: ResponseInit) => Response'.
```

**Root cause:** `MiddlewareContext` exposes a heavily-overloaded `get(key)` method whose return type depends on the context entry keys. When a controller declares its own middleware (`middleware: [requireAuth(), ...]`), the handler context's `auth` entry becomes `GoodAuth<User>` (from `requireAuth`) instead of `AuthState<User>` (from root `loadAuth`), so the `get()` overload set differs from `AppContext`'s. TypeScript rejects the whole-object assignment via method variance even though every `property:` entry matches. Whole `AppContext` params only work for route handlers registered without controller middleware (e.g. `router.get(...)` with `createAction`).

**Solution:** type helper params as a `Pick<AppContext, ...>` of exactly the members used. `Pick` selects only the `property:` entries (db, url, session, render, request, auth, logger), which are identical between the handler context and `AppContext`, so assignment is clean:

```typescript
// ❌ Whole AppContext — fails via get() method variance
async function loadPageData(context: AppContext, ...) { ... }

// ✅ Pick of used members — property-based, assignable
async function loadPageData(context: Pick<AppContext, 'db' | 'session' | 'url'>, ...) { ... }
// single-member: { render: AppContext['render'] }, { url: AppContext['url'] }, db: AppContext['db']
```

TS flags a member you use but forgot to include in the Pick ("Property 'auth' does not exist on type 'Pick<...>'"), so the slice stays honest. Verified: the initial `context: AppContext` pass produced 60 errors across 10 controllers; the `Pick` pass compiles with zero.

Use when writing a helper that receives `context` from a `createController` handler, replacing `context: any`, or when a whole-`AppContext` param fails with "The types returned by 'get(...)' are incompatible".

## Context Keys and Dependency Flow

### What This Covers

Exposing a typed `context.<property>` from middleware, and keeping `AppContext` derivation free of circular imports. Read this when adding middleware that provides a typed function/value on `context`, when a `Symbol` context key errors, or when `AppContext` silently degrades to `DefaultContext`.

### Use createContextKey not Symbol for Middleware Context Properties

When adding custom middleware that should expose a typed property on the request context (e.g. `context.mailer`), using `Symbol` as the context key causes TypeScript errors:

```ts
// ❌ Does NOT work
export const Mailer = Symbol('mailer')
context.set(Mailer, sendEmail, { property: 'mailer' })
// Error: Symbol is not assignable to parameter of type 'object'
```

The Remix type system expects context keys to be `object` types, and `Symbol` is a `symbol`, not an `object`.

**Solution:** Use `createContextKey` from `remix/router` to create a typed context key, then use it with `Middleware<{ key; value; property }>` and `context.set()`:

```ts
const MailerContext = createContextKey<SendEmailFn>()
export function mailer(): Middleware<{ key: typeof MailerContext; value: SendEmailFn; property: 'mailer' }> {
  return (context, next) => {
    context.set(MailerContext, createSendEmail(transport), { property: 'mailer' })
    return next()
  }
}
```

The `property` name automatically becomes a typed property on the context. No `declare module` augmentation needed.

#### Reference: `app/middleware/json-render.ts`

`createContextKey` + `Middleware<{ key, value, property: 'json' }>`, enabling `context.json(...)`.

### Avoiding Circular Dependencies

When deriving `AppContext` from `createMiddleware()`, placing the middleware factory in `router.ts` and re-exporting its type from `types/context.ts` creates a circular dependency:

```
router.ts → controllers → types/context.ts → router.ts
```

TypeScript silently resolves `AppContext` to `DefaultContext` — middleware-provided properties (`context.formData`, `context.auth`, `context.render`) disappear from the type system.

**Solution: One-directional dependency flow** — place `createNewappMiddleware()` in a file with no dependency on `router.ts` or controllers:

```
app/middleware/root.ts         ← createNewappMiddleware() lives here
app/types/context.ts           ← imports from root.ts, derives AppContext
app/router.ts                  ← imports from both
```

Dependency flow:

```
router.ts → middleware/root.ts + types/context.ts → middleware/*.ts
```

`createNewappMiddleware()` lives in `app/middleware/root.ts` and imports only `remix/*` + sibling middleware. `app/types/context.ts` derives `AppContext` from `ReturnType<typeof createNewappMiddleware>`; `app/router.ts` imports both.

```typescript
// app/types/context.ts — type-only import, erased at runtime
import type { MiddlewareContext } from 'remix/router'
import type { createNewappMiddleware } from '../middleware/root.ts'
export type AppContext = MiddlewareContext<ReturnType<typeof createNewappMiddleware>>
```

```typescript
// app/router.ts — no cycle
import { createRouter } from 'remix/router'
import { createNewappMiddleware } from './middleware/root.ts'
import type { AppContext } from './types/context.ts'
```

Use when migrating to `createMiddleware()`, when the factory accepts parameters, whenever `export type { AppContext } from '../router.ts'` appears in `context.ts`, or if TypeScript reports "Property 'formData' does not exist on type 'RequestContext<{}...'" after refactoring.

## Remix HTTP Headers

**Source:** `remix-headers`

Covers `remix/headers`.

For the SuperHeaders API (lazy typed property accessors on a `Headers` subclass), the individual header classes, and the raw `parse`/`stringify` helpers, see `node_modules/remix/src/headers/README.md`.

### Caveats: Typed Classes Handle Quoting Natively

When migrating from raw `headers.set('Name', value)` to typed classes, don't pre-escape values — the classes handle RFC quoting:

```ts
// ❌ Unnecessary — typed class handles quoting
headers.contentDisposition = {
  type: 'attachment',
  filename: filename.replace(/"/g, '\\"'), // don't pre-escape
}

// ✅ Correct — pass clean values, ContentDisposition quotes when needed
headers.contentDisposition = {
  type: 'attachment',
  filename: filename.replace(/[\r\n"]/g, ''), // strip only truly invalid chars
}
```

The `toString()` → `quote()` chain:

- Quotes when the value contains `"`, `\`, `;`, or a space
- Escapes both `"` and `\` inside the quotes
- Only wraps in quotes when necessary

Similarly, `Content-Length` accepts `number` directly — no `String()` wrapping needed:

```ts
headers.contentLength = buffer.length // ✅ not String(buffer.length)
```

`ContentType` (subpath `remix/headers/content-type`) is **browser-safe** — importable from
clientEntry-shared modules — so prefer `ContentType.from(value).mediaType` over a hand-rolled
`split(';')` for MIME/media-type normalization (hardened for quoted/parameterized values,
#11901). It preserves the media type's original case, so lower-case it yourself:

```ts
import { ContentType } from 'remix/headers/content-type'

let mediaType = ContentType.from('text/plain; charset=utf-8').mediaType // 'text/plain'
```

### References

- `node_modules/remix/src/headers/README.md` — full docs with per-header examples
