# Controllers, Context, Headers, and Route Contracts

**Consolidated:** 2026-12-17 from `controllers-and-context.md`, `route-contract-and-controllers.md`, `controller-refactors.md`.

Consolidated from: `controller-routing-and-types.md`, `context-keys-and-dependency-flow.md`, `headers.md`. Each section keeps the original app seams and traps; vendor API detail stays in the installed guides and package READMEs.

## Controller Routing and Types

### What This Covers

Choosing the right controller form and keeping the handler `context` typed. Read this when the task involves:

- `createController` vs `createAction` and the matching router call
- `form()` routes (virtual `index` + `action` sub-routes)
- Explicit generics on `createController()` when passing `context.auth` to a typed helper
- Typing helper params with `Pick<AppContext, ...>` instead of the whole `AppContext`

For typed context keys and dependency flow, see `controllers-and-context.md`. For consolidating controllers, see `controllers-and-context.md`.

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

---

## Route Contract and Controllers

**Source:** Installed guide `node_modules/remix/guides/02-routing-and-controllers.md` — route-builder table (§"Route builders: route, get, post, put, del, form, resources"), `resources()`/`resource()` options (§"Route builders: route, get, post, put, del, form, resources"), action-context table (§"Controllers and actions"), request-header note (§"Responses, redirects, headers, and errors"), controller mapping and ownership (§"Mapping controllers"). Cross-checked against `node_modules/remix/src/fetch-router/README.md` (resource options §"Resource-based Routes"; controllers and middleware §"Controllers and Middleware") and the installed source `node_modules/.pnpm/@remix-run+fetch-router@*/node_modules/@remix-run/fetch-router/src/lib/` (`route-helpers/resources.ts`, `route-helpers/method.ts`, `router.ts`).

**Extracted:** 2026-09-26

**Re-validated (2026-12-15):** against preview release `v0.0.20261215-main-8c0f8106` / source `8c0f8106` (`remix` `3.4.0` / `@remix-run/fetch-router` `1.1.0` as installed). Chapter 02 is byte-identical across every retained install (`7b157437`, `8493fd30`, `8c0f8106`; md5 `c6b780885f62c84f8e0a4fc3ba2545dd`) and last changed at `eaa28493` (#12509: composed route files such as `app/actions/**/routes.ts` must be in `allowFiles` when browser modules import them — the app has no composed route files and imports the allowlisted root `app/routes.ts`). The #12448 static-route fast path and HEAD/405 semantics anchors remain: `headResponse()` `fetch-router/src/lib/router.ts:259-271`, `finalizeDirectResult()` `:414-434`, `resolveFromMatchAll()` `:478-526`, `resolveRoute()` `:555-601`, `dispatchWithRouterMiddleware()` `:635-671`, `mergeMiddleware()` `:299`. The §02 re-audit refreshed all app line anchors and fixed `lists.copyItems`' route-param guard. Previously: 2026-11-25 d7d106ea; 2026-11-18 validated the PATCH leaves and the `resources()`-hardcodes-PUT finding; 2026-11-14 refreshed app line references and the route-param guard convention; 2026-11-11 covered #12190's HEAD GET-fallback body strip.

**Context:** Adding or registering a route or controller in this app: picking resource-helper options, wiring a nested route map, reading the built-in action context (`context.has`, `context.router`, `context.headers`), or inspecting an opaque `RoutePattern` without reaching into its internals.

### Problem

The guide introduces the route map, route builders, and controller ownership, but this app relies on parts the guide only mentions in passing (resource `exclude`, any-method leaves, nested-map registration), and the failure modes are easy to misread. A missing action does not fail on the first request; a controller cannot reach nested maps; `context.headers` is not a response-header channel. Copying the guide examples verbatim (`only`, `param`) produces a route contract that does not match the app.

### Solution

#### Resource helpers: the app uses `exclude`, the guide shows `only`

- Guide §"Route builders: route, get, post, put, del, form, resources" documents `only` and `param`. `resources()`/`resource()` also accept `exclude` (the complement of `only`) and `names`; `only` and `exclude` are mutually exclusive, enforced at the type level (`only?: never`) and at runtime (`Cannot specify both "only" and "exclude" options`). See `node_modules/remix/src/fetch-router/README.md` §"Resource-based Routes" and the installed `route-helpers/resources.ts` / `route-helpers/resource.ts`.
- This app still uses `exclude` for the generated resources: `app/routes.ts:337` (`verwaltung.resources` = `exclude: ['new', 'edit']` → index/show/create/update/destroy) and `app/routes.ts:339` (`verwaltung.offeringConfigs`). `appointment.types` is now an explicit route map at `app/routes.ts:93` (`index`/`create`/`update`/`destroy`) because `resources()` hardcodes `PUT` for `update` (`route-helpers/resources.ts`: `update: { method: 'PUT'; pattern: '/:id' }`); the explicit map lets `update` be PATCH without changing the other leaves. If you add a resource, keep the `exclude` spelling so the generated leaves stay consistent with the sibling routes; do not convert to `only` just because the guide uses it.
- Generated leaf names are conventional (`index`, `new`, `show`, `create`, `edit`, `update`, `destroy`) unless `names` renames them, and the path variable defaults to `id` unless `param` changes it. This app passes neither for these maps.
- `appointment.types` is its own nested route map, so it has its own doctor entry point (`app/actions/appointment/types/controller.tsx`, a re-export of `appointmentTypes` in `app/actions/appointment/controller.tsx:455`) and its own `router.map(routes.appointment.types, appointmentTypes)`. It is hand-written rather than generated by `resources()`, but the leaf names and doctor/controller wiring are unchanged.

#### `patch`, `head`, `options`, and bare-string (any-method) leaves

- Guide §"Route builders: route, get, post, put, del, form, resources" lists the method builders; `patch`, `head`, and `options` are exported from `remix/routes` exactly like `get`/`post` (`route-helpers/method.ts`). This app imports `patch` at `app/routes.ts:1`; the PATCH leaves are `routes.lists.update` (`app/routes.ts:43`), `routes.appointment.update` (`:90`), and `routes.appointment.types.update` (`:96`). `head`/`options` remain unused; adding one is still a new import from `remix/routes`.
- `head` interacts with `GET`: a `GET` route also serves `HEAD`, and an explicit `HEAD` route wins for `HEAD` (`node_modules/remix/src/fetch-router/README.md` §"HEAD Requests"). Since #12190 the fallback is picked while resolving the route (the most specific `GET` match, installed `fetch-router/src/lib/router.ts:478-526` in `resolveFromMatchAll()` / `:555-601` in `resolveRoute()`; #12448 added the exact-static fast path ahead of this resolver while preserving the same HEAD/405 fallbacks), and the body is stripped **after** router middleware returns: `dispatchWithRouterMiddleware()` awaits `runMiddleware(...)` and only then passes the response through `headResponse()` (`:635-671`, and for direct dispatch `finalizeDirectResult()` at `:414-434`), which cancels the GET body and returns `new Response(null, { status, statusText, headers })` (`:259-271`). Ordering rule: router middleware sees the **GET** response (its status and headers), and any header it adds survives on the `HEAD` response; only the body is dropped. Do not move header stamping into the route handler for HEAD — put it in router middleware, after `next()`. This app registers no `HEAD` leaves and relies on the fallback; `app/actions/home/controller.test.ts` §"HEAD requests served by the GET fallback" guards `HEAD /` and `HEAD /health` (GET status, all stable headers, empty body, and exactly one middleware pass via the first logger).
- A bare-string leaf (`webhook: "/webhooks/github"`, guide §"Route builders: route, get, post, put, del, form, resources") produces a `Route<'ANY', ...>` that matches any method, so its action must branch on `context.method`. This app has no `ANY` leaf today: the webhook/callback endpoints are `post(...)` (`app/routes.ts` `system.*`, mapped with `router.post(...)` in `app/router.ts`). If you add an `ANY` leaf, `context.method` is the field to switch on — the same field `app/middleware/uploads.ts:252` reads (`context.method === 'POST'`).

#### Mutation method taxonomy: PATCH vs PUT vs POST

- **PATCH — partial payload.** `routes.lists.update` (the `/lists` editor autosave, keepalive flush, and inline rename; `listsPatchSchema` is all-optional with an explicit "at least one of title/description/items" check and `patchList` applies only present fields under `If-Match`), `routes.appointment.update` (the client appointment grid's title/slot writes; `appointmentUpdateSchema` is all-optional and the handler merges omitted slot bounds with the stored row), and `routes.appointment.types.update` (rename; only `title` is optional).
- **PUT — full editable representation.** Admin clients/users/lists, offerings, verwaltung appointments, generated `resources`/`offering-configs`, and `/api/lists/:id` (description and items are required). Do not convert these for consistency: PUT's contract is a full replacement, and the payloads really are complete forms.
- **POST — commands/actions.** The client status/user-disabled row toggles, lists move/copy/merge/delete, notifications mark-read, page-size, resend, and chat/agent actions. These are operations, not partial resource representations.
- **`resources()` hardcodes PUT for `update`.** The generated `update` leaf is `{ method: 'PUT'; pattern: '/:id' }` (`route-helpers/resources.d.ts`), so a PATCH conversion of a generated resource must replace the helper with an explicit `route(...)` map that preserves `index`/`create`/`update`/`destroy` (as done for `appointment.types` at `app/routes.ts:93`). There is no resource option that changes the method.
- **Method plumbing.** `RestfulForm` supports any method and emits `_method=PATCH`; `methodOverride()` and CSRF already accept it. Direct client fetches send the real PATCH with `X-Csrf-Token`. `navigator.sendBeacon` cannot send PATCH, so the lists keepalive flush stays `fetch(..., { keepalive: true })` (`app/actions/lists/public/lists-api.ts:274-289`).
- **Conversion checklist.** Change the route helper and every client fetch method; update server tests, browser/e2e method assertions (`init.method`, `waitForResponse`, and the appointment fetch-capture helper), and the learned references. Keep the `GET /:id` action-path resolvers and frame routing unchanged — only the HTTP method changes.

#### Idempotent row actions: submit the desired state, not a toggle

- A row action that flips current state (status active/inactive, user disabled/enabled) is not retry-safe: a POST that commits but loses its response, or a double submit, re-reads the new state and flips it back. Submit the **promised target state** in a hidden field instead (`desired_status` / `desired_disabled`), apply that target in the handler, and no-op when the row is already there.
- On the no-op path, skip the DB write, audit entry, and `token_version` bump. Keep the old flip behavior when the field is absent (stale pre-deploy forms), and fail an explicit but invalid target with a flash error rather than silently falling back.
- App anchors: `app/actions/client/controller.tsx` (`toggleStatus`), `app/actions/client/grid-page.tsx` (`desired_status`), `app/actions/admin/users/controller.tsx` (`toggleDisabled`), `app/ui/admin-users-page.tsx` (`desired_disabled`); idempotency tests live in `app/actions/client/controller.test.ts` and `app/actions/admin/admin-users.test.ts`.

#### A controller owns only its direct leaves; nested maps are registered separately

- Guide §"Mapping controllers". `router.map(routeMap, controller)` walks only the direct `Route` leaves of `routeMap`; a nested map key is never auto-registered and needs its own `router.map(nestedMap, nestedController)` call.
- This app follows that rule: the root map controller owns only `assets`/`home`/`health` (`app/actions/controller.tsx` re-exports `app/actions/home/controller.tsx`), while each branch (`routes.lists`, `routes.appointment`, `routes.appointment.types`, each `routes.verwaltung.*`, `routes.admin.clientsService`) is mapped separately in `app/router.ts:69-166`. The clearest example is `app/router.ts:134-135`: `routes.appointment` and `routes.appointment.types` are two controllers (`appointment`, `appointmentTypes`) for two maps.
- `router.map(...)` validates at registration, not on the first request. A missing direct leaf throws `TypeError: Missing action <key> in controller`; a nested map key placed inside `actions` throws `Cannot map nested route map key <key> in controller actions; call router.map() for that route map separately`; an unknown key throws `Unknown action <key> in controller` (installed `fetch-router/src/lib/router.ts` (`mapController`)). In this app the calls run inside `createNewappRouter()` (`app/router.ts`), which `server.ts` invokes at module eval and tests use via `app/test-router.ts`, so the failure surfaces at import/startup — the setup-time throw guide §"Mapping controllers" describes.

#### Controller middleware does not flow into nested route maps

- Guide §"Mapping controllers". `controller.middleware` is merged into each direct leaf registered from that controller (installed `fetch-router/src/lib/router.ts` (`mergeMiddleware` in `mapController`)); it is not inherited by a nested map mapped separately. If a nested branch needs the same boundary, put the middleware on that branch controller or share the middleware array.
- App seam: `routes.lists` and `routes.appointment` each declare `middleware: [requireAuth()]` on their own controller (`app/actions/lists/controller.tsx:113`, `app/actions/appointment/controller.tsx:119`), and the nested `appointment.types` controller repeats `requireAuth()` (`app/actions/appointment/controller.tsx:456`). The `requireAuth` on `routes.appointment` does not cover `routes.appointment.types`; the repetition is required, not redundant. The same pattern holds for the admin boundary on `routes.verwaltung.resources` (`app/actions/verwaltung/resources/controller.tsx:230`).

#### Built-in action context: `has`, `router`, and the request-only `headers`

- `context.has(key)` returns whether a value was stored for a context key; it checks the context map only, so a key with a `defaultValue` reads `false` from `has` while `get` returns the default. Use it to detect whether an earlier middleware actually ran. There is no current app caller (grep `context.has(` under `app/` is empty); the context-key work is in `references/remix-controllers/controllers-and-context.md`.
- `context.router` (guide §"Controllers and actions") is the router handling the request; the getter throws `No router found in request context.` when unset. It is the seam for re-entering the pipeline from middleware: `app/middleware/frame-redirect.ts:94-107` calls `context.router.fetch(followRequest)` (signal at `:97`) to follow an in-frame redirect. That internal fetch bypasses `createRequestListener` (no client address, no `onError`), so anything the server boundary injects (such as `X-Client-Ip`) must be forwarded explicitly — as that call does for the `Cookie` header.
- `context.headers` is a mutable copy of the request headers (guide §"Controllers and actions"); guide §"Responses, redirects, headers, and errors" states that it is not the response headers and that controllers have no response-header API — return a `Response` and set its headers. App seam: `app/middleware/frame-redirect.ts` reads request headers from `context.request.headers`, builds request headers into a `Request`, and writes response headers with `frameResponse.headers.set(...)` on the returned `Response`. Do not look for a `context.response` or a context header setter.

#### Route params are strings — guard id-shaped params before SQL

- Guide §"Controllers and actions": route matching guarantees the param exists and is typed as a `string`; it does not guarantee a number. `:id` matches `abc`, `1.5`, and `1e30` just as readily as `42`, and a raw value handed to an `int4` comparison makes PostgreSQL throw (`Database execution failed`), which surfaces as a 500.
- App convention (landed in the 2026-11-14 §02 re-audit): `parseId(context.params.id)` (safe-integer parse, so `1.5`/`1e30` fail) then a `< 1` bound check before any id query. Mutations flash `Ungültige ID.` and PRG (`303`) back to the grid; GET `show` resolvers redirect to the grid, matching their missing-row branch.
- Match the expected-failure representation to the request (2026-11-28 §12 audit). A document/native-form or `X-Remix-Frame` request needs the HTML page/fragment; a JSON 4xx inside a frame is a non-HTML body, so the app's resolver replaces it with the generic recovery card. `app/actions/admin/users/controller.tsx` now uses `isPageRequest()` (frame or document) to re-render the 403 grid fragment and to flash + PRG missing/invalid update/delete ids, while API/bare-`fetch` clients keep JSON. Do not let a missing row fall through to `updateMany` (0 rows) and redirect as success.
- Fixed seams: `app/actions/verwaltung/resources/controller.tsx:246` (show), `:371` (update), `:443` (destroy); `app/actions/verwaltung/offering-configs/controller.tsx:442` (show), `:591` (update), `:672` (destroy); `app/actions/verwaltung/appointments/controller.tsx:325` (show), `:488` (update), `:644` (destroy); `app/actions/verwaltung/offerings/controller.tsx:424` (update), `:495` (destroy); `app/actions/appointments-new/controller.tsx:593` (destroy). The 2026-12-15 §02 re-audit also moved `lists.copyItems` off `Number(context.params.id)` + `s.number()` + `Number.isInteger` (which accepted `1e30` and other unsafe integers as valid ids and reached SQL) onto `parseId`, with `Number.isSafeInteger` for the JSON `targetId`; regression: `app/input-validation.test.ts` (§ "rejects an exponential list id or target id on copy-items").
- The raw-SQL helpers still take the id as a `string` (`fetchAppointmentEditRow`, `updateOffering`, `deleteOffering`, `getAppointmentRow`, `adminUpdateAppointment`, `adminDeleteAppointment`), so pass the original validated string, not `Number(...)`; `parseId` is the guard, not the value conversion. Tests cover each seam with a non-numeric id.

#### Probe route-param robustness through the test router

Green suites exercise valid ids only, so a `/:id` leaf can 500 on malformed input for months.
Probe every id leaf with a throwaway server test (`tmp/` is gitignored; imports resolve to
`../app/...`):

```ts
import { test } from 'remix/test'
import { router } from '../app/test-router.ts'
import { createAuthCookieWithCsrf } from '../test/utils.ts'
import { routes } from '../app/routes.ts'

test('probe malformed route ids', async () => {
  let session = await createAuthCookieWithCsrf()
  // Build each path through the route tree so a route rename cannot turn this
  // probe into a 404 false negative; only the :id value is deliberately bad.
  let paths = [
    routes.verwaltung.resources.show.href({ id: 'abc' }),
    routes.verwaltung.offeringConfigs.show.href({ id: 'abc' }),
    routes.verwaltung.appointments.show.href({ id: 'abc' }),
  ]
  for (let path of paths) {
    try {
      let response = await router.fetch('https://remix.run' + path, {
        headers: { Cookie: session!.cookie },
        redirect: 'manual',
      })
      console.log(path, '->', response.status)
      await response.text()
    } catch (error) {
      console.log(path, '-> THREW', (error as Error).message)
    }
  }
})
```

Run `NODE_ENV=test npx remix test --type server --concurrency 1 tmp/probe-route-ids.test.ts`.
`THREW Database execution failed` is the int4 failure the `parseId` guard prevents. For
`PUT`/`DELETE` leaves send the real method plus `X-Csrf-Token: session.csrfToken` (no `_method`
override when calling `router.fetch` directly). Turn each confirmed throw into a regression test
next to its controller, then delete the probe. Audit-workflow context:
`docs/guide-chapter-audit.md` §3.

#### `RoutePattern` is opaque — use the public API

Do not read pattern internals (`route.pattern._parts`, `route.pattern.pathname.tokens`, `route.pattern.hostname.tokens`). Use the public surface documented in `node_modules/remix/src/route-pattern/README.md`:

- `route.pattern.source` / `toString()` — normalized pattern string
- `route.pattern.toJSON()` — serialized `protocol`/`hostname`/`port`/`pathname`/`search` parts
- `getRoutePatternCaptures(route.pattern)` — `{ part, type, name, optional }[]` for variables/wildcards, in source order

The app's `routeParentPath()` (`app/ui/navigation.ts`) derives a parent path without token walking:

```ts
function routeParentPath(route: { pattern: { source: string } }): string {
  return route.pattern.source.replace(/\/[:*][^/]*$/, '/')
}
```

### When to Use

- Adding or reshaping a CRUD route with `resources()`/`resource()` and deciding `only` vs `exclude` in this app.
- Registering a controller for a route map whose branches are handled by their own controllers, or triaging a `Missing action` / `nested route map key` / `Unknown action` throw at startup.
- Adding a `patch`/`head`/`options` leaf, an any-method (bare-string) route whose handler must check `context.method`, or a `HEAD` request served by the `GET` fallback (body stripped after router middleware; middleware sees the GET response). The app's PATCH leaves are partial updates; full forms stay PUT and commands stay POST.
- Converting a partial PUT endpoint to PATCH (`resources()` hardcodes PUT for generated resources), or hardening a retrying row action so it submits the desired state and no-ops when already current.
- Reading `context.has`, `context.router`, or `context.headers` inside middleware/actions and expecting response-side behavior from `context.headers`.
- A `RoutePattern` property stops typechecking, or you need a route's variables/wildcards (`getRoutePatternCaptures()` replaces token walking; `routeParentPath()` shows the string-based parent-path rewrite).

### Reference

- `app/routes.ts` — route contract; `app/router.ts` — `router.map(...)` wiring; `app/actions/` — controllers and doctor entry points.
- Installed source of truth for ownership and validation: `node_modules/.pnpm/@remix-run+fetch-router@*/node_modules/@remix-run/fetch-router/src/lib/router.ts` (`mapController`) and `.../route-helpers/resources.ts`.

---

## Controller Consolidation and Error-Handling Tests

Consolidated from: `controller-consolidation.md`, `error-centralization-tests.md`. Each section keeps the original app seams and traps; vendor API detail stays in the installed guides and package READMEs.

### Controller Consolidation (Mechanical Process)

#### What This Covers

Merging flat kebab-case controller directories into a parent `controller.tsx` as named exports. Read this when `remix doctor` warns "does not match any route map", when related logic is scattered across many small directories, or when a consolidation must not break imports/tests.

#### Problem

Flat kebab-case controller directories (`app/actions/auth-login/controller.tsx`, `app/actions/admin-chatlog/`) work correctly but produce `remix doctor` "does not match any route map" warnings and scatter related logic across many directories. Consolidating sub-route controllers into the parent's `controller.tsx` as named exports requires handling naming conflicts, import deduplication, type exports, and router updates.

##### Step 1: Plan the consolidation

Identify which flat dirs map to which parent:

```
Flat dir              Route key              Parent dir
auth-login/           routes.auth.login      auth/
admin-chatlog/        routes.admin.chatlog   admin/
admin-offerings/      routes.verwaltung.offerings  verwaltung/
agent/                routes.ai.agent        ai/
```

Count total lines of all source controllers to anticipate file size.

##### Step 2: Identify naming conflicts

When merging multiple controllers, scan for:

**Constant conflicts** — same name used in multiple files with different values:

```
PAGE_SIZE = 5    (chatlog)
PAGE_SIZE = 15   (users)       → must rename each uniquely
PAGE_SIZE = 12   (offerings)
```

Prefix with controller name: `CHATLOG_PAGE_SIZE`, `USERS_PAGE_SIZE`, `OFFERINGS_PAGE_SIZE`.

**Type conflicts** — same type name with different shapes:

```
interface ResourceOption { id: string; description: string }     // offerings
interface ResourceOption { id: number; description: string }     // offering-configs
```

Rename: `OfferingsResourceOption`, `OfferingConfigResourceOption`.

**Schema conflicts** — same `createSchema`/`updateSchema` in multiple controllers:
Rename: `appointmentCreateSchema`, `appointTypeCreateSchema`.

##### Step 3: Merge imports

Collect all imports from source files by category (remix, app modules, UI), deduplicate. Remove UI-only imports (`Handle`, `css`, `theme`, page components) if extracting pages to `pages.tsx`.

##### Step 4: Check for external type consumers

UI files may import types from the flat controller paths:

```typescript
// Old — fails after deleting flat dir:
import type { AppointmentRow, ResourceOption } from '../actions/admin-appointments/controller.tsx'

// New — point to consolidated file with renamed types:
import type {
  AppointmentRow,
  AppointmentResourceOption,
} from '../actions/verwaltung/controller.tsx'
```

Add `export` to all type interfaces that UI files consume. Search: `grep -r "from.*<old-path>" app/ui/`.

##### Step 5: Convert defaults to named exports

```typescript
// Before (in separate files):
export default createController(routes.auth.login, { ... })  // auth-login/controller.tsx
export default createController(routes.auth.register, { ... }) // auth-register/controller.tsx

// After (in parent controller.tsx):
export const authLogin = createController(routes.auth.login, { ... })
export const authRegister = createController(routes.auth.register, { ... })
```

The parent route keeps its default export only if it's the only one (otherwise all become named).

##### Step 6: Update router.ts

Replace individual imports with a single consolidated import:

```typescript
// Before:
import loginController from './actions/auth-login/controller.tsx'
import registerController from './actions/auth-register/controller.tsx'

// After:
import { authLogin, authRegister } from './actions/auth/controller.tsx'
```

Update all route mappings to use the new names.

##### Step 7: Delete flat directories and relocate tests

```bash
git rm -r app/actions/auth-login/

# Restore test files to new location:
git show HEAD:app/actions/auth-login/controller.test.ts > app/actions/auth/auth-login.test.ts
```

##### Step 8: Extract page components (if applicable)

If controllers have inline page components (common for auth, uncommon for admin), extract them to `pages.tsx`:

```typescript
// controller.tsx:
import { LoginPage } from './pages.tsx'

// pages.tsx:
export function LoginPage(handle: Handle<LoginPageProps>) { ... }
```

UI-only imports (`Handle`, `css`, `theme`, page building blocks) move to `pages.tsx`; business logic imports stay in `controller.tsx`.

##### Step 9: Verify

```bash
npm run typecheck    # catches missing imports, wrong type names
npm run lint         # catches const/let issues
```

##### Step 10: Understand remix doctor false warnings

After consolidation, `remix doctor` may produce false-positive warnings like:

```
[WARN] Action controller app/actions/admin-appointments/controller.tsx does not match any route map.
[WARN] Directory app/actions/auth does not match any route-map key path.
```

**These are benign.** The doctor's heuristics expect flat `*-controller.tsx` filenames in `app/actions/`, not `directory/controller.tsx`. All routes work correctly via `router.ts` explicit mapping. Confirm with:

```bash
npm run typecheck    # passes — imports resolve
npm test             # passes — routes work
```

### Middleware Error Centralization Test Shift

#### What This Covers

Why existing tests break (in non-obvious ways) when error handling moves from individual controllers into shared middleware. Read this when centralizing body parsing, validation, or auth into middleware and tests unexpectedly fail.

#### Problem

When you centralize error handling (body parsing, validation, auth) from individual controllers into shared middleware, existing tests break in non-obvious ways:

```
Before:           After:
┌──────────┐      ┌──────────────┐
│ Controller│     │  Middleware   │ ← new error source
│ try/catch │     │ parse body    │
│ return 400│     │ return 400    │
└──────────┘      └──────────────┘
                        │
                   ┌──────────┐
                   │ Controller│
                   │ body ready│
                   └──────────┘
```

Common test failures:

1. **Wrong status code** — test sends bad JSON expecting 200 + error body, now gets 400 from middleware
2. **Wrong error format** — middleware returns `{ error: "..." }` but controller returned `{ errors: [...] }`
3. **Wrong error location** — test asserts on controller-specific side effects (logging, DB writes) that no longer happen because middleware short-circuits
4. **Missing header checks** — test validates Content-Type in controller; middleware now handles it, but the handler has no guard and `undefined` body causes runtime errors
5. **Null body storage** — test sends non-JSON Content-Type with JSON body; middleware skips parsing, body is `undefined`, but controller tries to `JSON.stringify(undefined)` which returns `undefined` (the value, not the string), causing DB constraint violations

#### Solutions

###### 1. Guard against undefined body in controllers

When middleware conditionally parses (only on matched Content-Type), controllers must handle the case where no body was parsed:

```ts
// ❌ Before — body was always set by try/catch
let body = await request.json()

// ✅ After — middleware may have skipped
let body = context.get(JsonBody)
if (!body) {
  return new Response('Expected JSON body', { status: 400 })
}
```

###### 2. Check test assertions against middleware-level responses

Tests that send invalid payloads now hit middleware, not the controller. Update assertions:

```ts
// ❌ Before — test checked controller-specific response
assert.equal(response.status, 422) // controller-level error

// ✅ After — middleware returns its own status
assert.equal(response.status, 400) // middleware-level error
```

###### 3. Keep defense-in-depth for streaming/chunked bodies

`Content-Length` is not present in chunked transfer encoding. Middleware that checks `Content-Length` for size limits can be bypassed. If controllers have existing post-parse size checks, keep them as defense-in-depth:

```ts
// Middleware: checks Content-Length (can be bypassed with chunked)
if (contentLength > maxSize) return 413

// Controller: re-checks serialized size (defense-in-depth)
let serialized = JSON.stringify(body)
if (serialized.length > MAX_SIZE) return 413 // keep this
```

###### 4. Update tests that check Content-Type rejection

Tests that send non-JSON Content-Type expecting controller-level rejection must be updated when middleware handles it:

```ts
// ❌ Before — controller checked Content-Type, returned 400
await POST('/webhook', { headers: { 'Content-Type': 'text/plain' } })
assert.equal(response.status, 400)

// ✅ After — middleware skips parse, controller returns 400
// OR middleware rejects earlier with different format
```
