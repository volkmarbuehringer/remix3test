# Controllers, Context, Headers, and Route Contracts

**Consolidated:** 2026-12-17 from `controllers-and-context.md`, `route-contract-and-controllers.md`, `controller-refactors.md`; 2026-12-23 absorbed `request-middleware.md`.

Consolidated from: `controller-routing-and-types.md`, `context-keys-and-dependency-flow.md`, `headers.md`. Each section keeps the original app seams and traps; vendor API detail stays in the installed guides and package READMEs.

## Controller Routing and Types

### What This Covers

Choosing the right controller form and keeping the handler `context` typed. Read this when the task involves:

- `createController` vs `createAction` and the matching router call
- `form()` routes (virtual `index` + `action` sub-routes)
- Explicit generics on `createController()` when passing `context.auth` to a typed helper
- Typing helper params with `Pick<AppContext, ...>` instead of the whole `AppContext`

For typed context keys and dependency flow, see § Context Keys and Dependency Flow below. For consolidating controllers, see § Controller Consolidation and Error-Handling Tests below.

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

Reference: `app/actions/auth/controller.tsx:694` (`authLogout`), wired in `app/router.ts`.

#### Complementary Pattern: `form()` Routes Need `createController`

The reverse situation also occurs. `createAction()` on a route defined with `form()` produces a different error:

```
error TS2344: Type '{ index: Route<"GET", "...">; action: Route<"POST", "...">; }'
does not satisfy the constraint 'ActionRoute'.
```

`form()` creates a virtual route map with `index` (GET) and `action` (POST) sub-routes, but `createAction` expects a single `Route` object.

**Fix:** `form()` creates `{ index, action }`; use `createController` with `actions.index`/`actions.action` and `router.map()`. Reference: `app/routes.ts:63` (`login: form('login')`) and the auth controller's form actions.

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

**Re-validated (2026-12-31):** against preview release `v0.0.20261221-main-9ab112e2` / source `9ab112e2` (`remix` `3.5.0` / `@remix-run/fetch-router` `1.1.1` as installed). Chapter 02 md5 is now `0f732b5b641d72ebff1fc97d5ba90c0d`; it changed after the 2026-12-15 audit (`8c0f8106`, md5 `c6b780885f62c84f8e0a4fc3ba2545dd`) at `9ab112e2` when #12330 added `createRouter({ errorHandler })` — the §"Responses, redirects, headers, and errors" paragraph now names the router `errorHandler` for thrown actions. The app already adopted it at `app/router.ts:55-59` (named `defaultHandler: notFound` at `app/ui/not-found-page.tsx:73-79`, `errorHandler: serverError` at `app/ui/server-error-page.tsx:85-94`). The 2026-12-31 §02 re-audit re-walked every section and the app drift since 2026-12-15: all route maps/leaves are registered (`remix doctor` 0 findings), the new `restore`/`restoreResolve`, `pageSizeResolve`, `destroyResolve` and `lists.insertList` leaves have handlers/GET twins/`parseId` guards (probed with malformed ids), and the two new hardcoded production URLs (`/ui` in `app/ui/theme/button.demo.tsx`, `/` in `app/ui/forbidden-page.tsx`) were converted to `routes.ui.index.href()`/`routes.home.href()`. No composed `app/actions/**/routes.ts` files exist; browser modules import the allowlisted root `app/routes.ts` (#12509). Vendor anchors refreshed at `1.1.1`: `headResponse()` `fetch-router/src/lib/router.ts:278-290`, `mergeMiddleware()` `:318-331`, `finalizeDirectResult()` `:433-453`, `dispatchWithErrorHandler()` `:457-474`, `resolveFromMatchAll()` `:519`, `matchStaticRoute()` `:569-594`, `resolveRoute()` `:596`, `dispatchDirect()` `:644-674`, `dispatchWithRouterMiddleware()` `:676-722`, `mapController()` `:829-871`, and the `errorHandler` option `:216-234`. Previously: 2026-12-15 8c0f8106 (refreshed app line anchors and fixed `lists.copyItems`' route-param guard); 2026-11-25 d7d106ea; 2026-11-18 validated the PATCH leaves and the `resources()`-hardcodes-PUT finding; 2026-11-14 refreshed app line references and the route-param guard convention; 2026-11-11 covered #12190's HEAD GET-fallback body strip.

**Context:** Adding or registering a route or controller in this app: picking resource-helper options, wiring a nested route map, reading the built-in action context (`context.has`, `context.router`, `context.headers`), or inspecting an opaque `RoutePattern` without reaching into its internals.

### Problem

The guide introduces the route map, route builders, and controller ownership, but this app relies on parts the guide only mentions in passing (resource `exclude`, any-method leaves, nested-map registration), and the failure modes are easy to misread. A missing action does not fail on the first request; a controller cannot reach nested maps; `context.headers` is not a response-header channel. Copying the guide examples verbatim (`only`, `param`) produces a route contract that does not match the app.

### Solution

#### Resource helpers: the app uses `exclude`, the guide shows `only`

- Guide §"Route builders: route, get, post, put, del, form, resources" documents `only` and `param`. `resources()`/`resource()` also accept `exclude` (the complement of `only`) and `names`; `only` and `exclude` are mutually exclusive, enforced at the type level (`only?: never`) and at runtime (`Cannot specify both "only" and "exclude" options`). See `node_modules/remix/src/fetch-router/README.md` §"Resource-based Routes" and the installed `route-helpers/resources.ts` / `route-helpers/resource.ts`.
- This app uses `exclude` for its one generated resource map: `app/routes.ts:367` (`verwaltung.resources` = `exclude: ['new', 'edit']` → index/show/create/update/destroy). `verwaltung.offeringConfigs` is an explicit route map at `app/routes.ts:369-379` (it gained `restore`/`restoreResolve` leaves on 2026-12-26), and `appointment.types` is an explicit route map at `app/routes.ts:99-104` (`index`/`create`/`update`/`destroy`) because `resources()` hardcodes `PUT` for `update` (`route-helpers/resources.ts`: `update: { method: 'PUT'; pattern: '/:id' }`); the explicit maps let `appointment.types.update` be PATCH and add non-generated leaves. If you add a resource, keep the `exclude` spelling for the generated map so its leaves stay consistent with the sibling routes; do not convert to `only` just because the guide uses it.
- Generated leaf names are conventional (`index`, `new`, `show`, `create`, `edit`, `update`, `destroy`) unless `names` renames them, and the path variable defaults to `id` unless `param` changes it. This app passes neither for these maps.
- `appointment.types` is its own nested route map, so it has its own doctor entry point (`app/actions/appointment/types/controller.tsx`, a re-export of `appointmentTypes` in `app/actions/appointment/controller.tsx:474`) and its own `router.map(routes.appointment.types, appointmentTypes)`. It is hand-written rather than generated by `resources()`, but the leaf names and doctor/controller wiring are unchanged.

#### `patch`, `head`, `options`, and bare-string (any-method) leaves

- Guide §"Route builders: route, get, post, put, del, form, resources" lists the method builders; `patch`, `head`, and `options` are exported from `remix/routes` exactly like `get`/`post` (`route-helpers/method.ts`). This app imports `patch` at `app/routes.ts:1`; the PATCH leaves are `routes.lists.update` (`app/routes.ts:43`), `routes.appointment.update` (`:96`), and `routes.appointment.types.update` (`:102`). `head`/`options` remain unused; adding one is still a new import from `remix/routes`.
- `head` interacts with `GET`: a `GET` route also serves `HEAD`, and an explicit `HEAD` route wins for `HEAD` (`node_modules/remix/src/fetch-router/README.md` §"HEAD Requests"). Since #12190 the fallback is picked while resolving the route (the most specific `GET` match, installed `fetch-router/src/lib/router.ts:519-567` in `resolveFromMatchAll()` / `:596-642` in `resolveRoute()`; #12448 added the exact-static fast path ahead of this resolver in `matchStaticRoute()` at `:569-594` while preserving the same HEAD/405 fallbacks), and the body is stripped **after** router middleware returns: `dispatchWithRouterMiddleware()` awaits `runMiddleware(...)` and only then passes the response through `headResponse()` (`:676-722`, and for direct dispatch `finalizeDirectResult()` at `:433-453`), which cancels the GET body and returns `new Response(null, { status, statusText, headers })` (`:278-290`). Ordering rule: router middleware sees the **GET** response (its status and headers), and any header it adds survives on the `HEAD` response; only the body is dropped. Do not move header stamping into the route handler for HEAD — put it in router middleware, after `next()`. This app registers no `HEAD` leaves and relies on the fallback; `app/actions/home/controller.test.ts` §"HEAD requests served by the GET fallback" guards `HEAD /` and `HEAD /health` (GET status, all stable headers, empty body, and exactly one middleware pass via the first logger).
- A bare-string leaf (`webhook: "/webhooks/github"`, guide §"Route builders: route, get, post, put, del, form, resources") produces a `Route<'ANY', ...>` that matches any method, so its action must branch on `context.method`. This app has no `ANY` leaf today: the webhook/callback endpoints are `post(...)` (`app/routes.ts` `system.*`, mapped with `router.post(...)` in `app/router.ts`). If you add an `ANY` leaf, `context.method` is the field to switch on — the same field `app/middleware/uploads.ts:305` reads (`context.method === 'POST'`).

#### Mutation method taxonomy: PATCH vs PUT vs POST

- **PATCH — partial payload.** `routes.lists.update` (the `/lists` editor autosave, keepalive flush, and inline rename; `listsPatchSchema` is all-optional with an explicit "at least one of title/description/items" check and `patchList` applies only present fields under `If-Match`), `routes.appointment.update` (the client appointment grid's title/slot writes; `appointmentUpdateSchema` is all-optional and the handler merges omitted slot bounds with the stored row), and `routes.appointment.types.update` (rename; only `title` is optional).
- **PUT — full editable representation.** Admin clients/users/lists, offerings, verwaltung appointments, generated `resources`/`offering-configs`, and `/api/lists/:id` (description and items are required). Do not convert these for consistency: PUT's contract is a full replacement, and the payloads really are complete forms.
- **POST — commands/actions.** The client status/user-disabled row toggles, lists move/copy/merge/delete, notifications mark-read, page-size, resend, and chat/agent actions. These are operations, not partial resource representations.
- **`resources()` hardcodes PUT for `update`.** The generated `update` leaf is `{ method: 'PUT'; pattern: '/:id' }` (`route-helpers/resources.d.ts`), so a PATCH conversion of a generated resource must replace the helper with an explicit `route(...)` map that preserves `index`/`create`/`update`/`destroy` (as done for `appointment.types` at `app/routes.ts:99`). There is no resource option that changes the method.
- **Method plumbing.** `RestfulForm` supports any method and emits `_method=PATCH`; `methodOverride()` and CSRF already accept it. Direct client fetches send the real PATCH with `X-Csrf-Token`. `navigator.sendBeacon` cannot send PATCH, so the lists keepalive flush stays `fetch(..., { keepalive: true })` (`app/actions/lists/public/lists-api.ts:303-315`).
- **Conversion checklist.** Change the route helper and every client fetch method; update server tests, browser/e2e method assertions (`init.method`, `waitForResponse`, and the appointment fetch-capture helper), and the learned references. Keep the `GET /:id` action-path resolvers and frame routing unchanged — only the HTTP method changes.

#### Idempotent row actions: submit the desired state, not a toggle

- A row action that flips current state (status active/inactive, user disabled/enabled) is not retry-safe: a POST that commits but loses its response, or a double submit, re-reads the new state and flips it back. Submit the **promised target state** in a hidden field instead (`desired_status` / `desired_disabled`), apply that target in the handler, and no-op when the row is already there.
- On the no-op path, skip the DB write, audit entry, and `token_version` bump. Keep the old flip behavior when the field is absent (stale pre-deploy forms), and fail an explicit but invalid target with a flash error rather than silently falling back.
- App anchors: `app/actions/client/controller.tsx` (`toggleStatus`), `app/actions/client/grid-page.tsx` (`desired_status`), `app/actions/admin/users/controller.tsx` (`toggleDisabled`), `app/ui/admin-users-page.tsx` (`desired_disabled`); idempotency tests live in `app/actions/client/controller.test.ts` and `app/actions/admin/admin-users.test.ts`.

#### A controller owns only its direct leaves; nested maps are registered separately

- Guide §"Mapping controllers". `router.map(routeMap, controller)` walks only the direct `Route` leaves of `routeMap`; a nested map key is never auto-registered and needs its own `router.map(nestedMap, nestedController)` call.
- This app follows that rule: the root map controller owns only `assets`/`home`/`health` (`app/actions/controller.tsx` re-exports `app/actions/home/controller.tsx`), while each branch (`routes.lists`, `routes.appointment`, `routes.appointment.types`, each `routes.verwaltung.*`, `routes.admin.clientsService`) is mapped separately in `app/router.ts:65-160`. The clearest example is `app/router.ts:128-129`: `routes.appointment` and `routes.appointment.types` are two controllers (`appointment`, `appointmentTypes`) for two maps.
- `router.map(...)` validates at registration, not on the first request. A missing direct leaf throws `TypeError: Missing action <key> in controller`; a nested map key placed inside `actions` throws `Cannot map nested route map key <key> in controller actions; call router.map() for that route map separately`; an unknown key throws `Unknown action <key> in controller` (installed `fetch-router/src/lib/router.ts` (`mapController`)). In this app the calls run inside `createNewappRouter()` (`app/router.ts`), which `server.ts` invokes at module eval and tests use via `app/test-router.ts`, so the failure surfaces at import/startup — the setup-time throw guide §"Mapping controllers" describes.

#### Controller middleware does not flow into nested route maps

- Guide §"Mapping controllers". `controller.middleware` is merged into each direct leaf registered from that controller (installed `fetch-router/src/lib/router.ts` (`mergeMiddleware` in `mapController`)); it is not inherited by a nested map mapped separately. If a nested branch needs the same boundary, put the middleware on that branch controller or share the middleware array.
- App seam: `routes.lists` and `routes.appointment` each declare `middleware: [requireAuth()]` on their own controller (`app/actions/lists/controller.tsx:147-148`, `app/actions/appointment/controller.tsx:125-126`), and the nested `appointment.types` controller repeats `requireAuth()` (`app/actions/appointment/controller.tsx:474-475`). The `requireAuth` on `routes.appointment` does not cover `routes.appointment.types`; the repetition is required, not redundant. The same pattern holds for the admin boundary on `routes.verwaltung.resources` (`app/actions/verwaltung/resources/controller.tsx:229-230`).

#### Built-in action context: `has`, `router`, and the request-only `headers`

- `context.has(key)` returns whether a value was stored for a context key; it checks the context map only, so a key with a `defaultValue` reads `false` from `has` while `get` returns the default. Use it to detect whether an earlier middleware actually ran. There is no current app caller (grep `context.has(` under `app/` is empty); the context-key work is in `references/remix-controllers/controllers-and-context.md`.
- `context.router` (guide §"Controllers and actions") is the router handling the request; the getter throws `No router found in request context.` when unset. It is the seam for re-entering the pipeline from middleware: `app/middleware/frame-redirect.ts:100-114` calls `context.router.fetch(followRequest)` (signal at `:103`, fetch at `:113`) to follow an in-frame redirect. That internal fetch bypasses `createRequestListener` (no client address, no `onError`), so anything the server boundary injects (such as `X-Client-Ip`) must be forwarded explicitly — as that call does for the `Cookie` header.
- `context.headers` is a mutable copy of the request headers (guide §"Controllers and actions"); guide §"Responses, redirects, headers, and errors" states that it is not the response headers and that controllers have no response-header API — return a `Response` and set its headers. App seam: `app/middleware/frame-redirect.ts` reads request headers from `context.request.headers`, builds request headers into a `Request`, and writes response headers with `frameResponse.headers.set(...)` on the returned `Response`. Do not look for a `context.response` or a context header setter.

#### Route params are strings — guard id-shaped params before SQL

- Guide §"Controllers and actions": route matching guarantees the param exists and is typed as a `string`; it does not guarantee a number. `:id` matches `abc`, `1.5`, and `1e30` just as readily as `42`, and a raw value handed to an `int4` comparison makes PostgreSQL throw (`Database execution failed`), which surfaces as a 500.
- App convention (landed in the 2026-11-14 §02 re-audit): `parseId(context.params.id)` (safe-integer parse, so `1.5`/`1e30` fail) then a `< 1` bound check before any id query. Mutations flash `Ungültige ID.` and PRG (`303`) back to the grid; GET `show` resolvers redirect to the grid, matching their missing-row branch.
- Match the expected-failure representation to the request (2026-11-28 §12 audit). A document/native-form or `X-Remix-Frame` request needs the HTML page/fragment; a JSON 4xx inside a frame is a non-HTML body, so the app's resolver replaces it with the generic recovery card. `app/actions/admin/users/controller.tsx` now uses `isPageRequest()` (frame or document) to re-render the 403 grid fragment and to flash + PRG missing/invalid update/delete ids, while API/bare-`fetch` clients keep JSON. Do not let a missing row fall through to `updateMany` (0 rows) and redirect as success.
- Fixed seams: `app/actions/verwaltung/resources/controller.tsx:246` (show), `:371` (update), `:443` (destroy); `app/actions/verwaltung/offering-configs/controller.tsx:486` (show), `:635` (update), `:718` (destroy), `:789` (restore); `app/actions/verwaltung/appointments/controller.tsx:352` (show guard at `:355`), `:538` (update guard at `:540`), `:728` (destroy), `:792` (restore); `app/actions/verwaltung/offerings/controller.tsx:476` (update guard at `:477`), `:547` (destroy guard at `:549`), `:603` (restore); `app/actions/appointments-new/controller.tsx:672` (destroy guard at `:679`). The 2026-12-26 server-confirmed undo routes (`restore`/`restoreResolve`) across lists, admin clients/messages/lists and verwaltung offerings/appointments/offering-configs all guard `context.params.id` with `parseId` before querying (e.g. `app/actions/client/controller.tsx:488`, `app/actions/admin/messages/controller.tsx:449`, `app/actions/admin/lists/controller.tsx:516`, `app/actions/lists/controller.tsx:918`; the 2026-12-31 probe confirmed malformed `abc`/`1e30` POST restores answer 303, GET twins resolve without 500, and `lists.insertList` with a malformed id answers 400). The 2026-12-15 §02 re-audit also moved `lists.copyItems` off `Number(context.params.id)` + `s.number()` + `Number.isInteger` (which accepted `1e30` and other unsafe integers as valid ids and reached SQL) onto `parseId` (`app/actions/lists/controller.tsx:714`), with `Number.isSafeInteger` for the JSON `targetId`; regression: `app/input-validation.test.ts` (§ "rejects an exponential list id or target id on copy-items").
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

---

## Request Middleware and the Server Boundary

**Source:** Installed guide `node_modules/remix/guides/03-request-handling.md` — Web request/response contract (§"The Web Request/Response contract"), Node server entry (§"The Node server entry"), `serve()` (§"serve()"), alternate runtimes (§"Alternate runtimes: Bun and Workers"), middleware ordering and scopes (§"Middleware ordering"), typed context and `RouterContext` (§"Typed request context"), common middleware table (§"Common middleware: form-data, render, static files, compression, logging"), and custom middleware (§"Custom middleware"). Cross-checked against the installed READMEs `node_modules/remix/src/node-fetch-server/README.md`, `node_modules/remix/src/compression-middleware/README.md`, and `node_modules/remix/src/logger-middleware/README.md`.

**Extracted:** 2026-09-26

**Re-validated (2026-12-15):** against preview release `v0.0.20261215-main-8c0f8106` / source `8c0f8106` (`remix` `3.4.0` / `@remix-run/fetch-router` `1.1.0` + `@remix-run/node-fetch-server` `1.1.0` as installed). Chapter 03 is byte-identical across the three retained installs (`7b157437`, `8493fd30`, `8c0f8106`; md5 `f65c1f5b6fff1d76826b952c41ebac80`) and unchanged from the `ca504176` content anchor. #12531 cancels an abandoned downstream response body when middleware throws after `next()` or returns a replacement after an abort; #12539 detects closed/destroyed HTTP/2 streams and cancels unconsumed bodies. #12450/#12451's single-pass listener and #12447’s async no-return behavior still hold: `runMiddleware()` waits for downstream work before rejecting an aborted request, and `throwIfRequestAborted()` does not follow a Promise response. Current listener anchors: `RequestLifecycle.isAbortError` at `request-abort.ts:84`, the aborted-response skip in `sendResponseForRequest` at `request-listener.ts:227`, `reader.cancel()` at `:1215`/`:1221`/`:1226`/`:1297`, and `createClientAddress` at `:432-441`.

**Re-validated (2026-12-21, §14 review follow-up):** against preview release `v0.0.20261221-main-4d083615` / source `4d083615` (`remix` 3.5.0; `@remix-run/fetch-router` 1.1.1, `@remix-run/node-fetch-server` 1.2.0, `@remix-run/render-middleware` 1.1.3). Three seams changed in this pass: `requestLogger()` now records a cooperative client-abort rejection as one `http.request` line with `status: 499`, `level: 'info'`, and `aborted: true` (no `error` field) instead of a 500; `render({ onError: reportRenderError })` marks a pre-shell render Error so `handleServerError()`/`reportServerError()` logs it once instead of twice; and the browser frame resolver cancels every discarded non-`render` response body. Anchors below are pinned to this build.

**Re-validated (2026-12-22, §14 errorHandler/review pass):** against `9ab112e2` — `router.ts` wires named `defaultHandler: notFound` and `errorHandler: serverError`, and cancellation audit follow-ups make `classifyWithAgent()` combine its timeout with the caller's `abortSignal` (`AbortSignal.any`, suppress cancellation logs), `EventBus.run(initialEvent, signal)` forward the scope signal to handlers, and the support-agent `classify_intent` tool forward `context.abortSignal`; browser `readEventStream()` now cancels a pending reader when its signal aborts and the chat controllers skip post-abort UI resets/listener leaks (`app/assets/streams/public/{read-sse,customer-chat-controller,support-agent-controller}.ts`).

**Re-validated (2026-12-27, §14 re-audit):** chapter 14 is unchanged at `9ab112e2` (md5 `dc8535147d6a7cb110ba8f3b21f0abdf`). App drift fixed across the error/cancellation seams: `serverError()` now checks `context.request.signal.aborted` before logging/rendering because `requestTimeout()` can abort the combined signal after it answered 504 while fetch-router only watches the original client signal (`app/ui/server-error-page.tsx:89`, guard in `app/ui/server-error-page.test.tsx`); `fetchSseStream()` propagates aborts while draining a non-2xx body and controllers re-check signals after fetch (`app/assets/streams/public/sse-post.ts:54-88`); Agent-Events resolution forwards the EventBus signal to `queryRows`/`queryRow` and checks between lookups (`app/actions/agent-events/handlers/resolve.ts:118-175`); query-backed PDF/export catches rethrow when `context.request.signal.aborted` rather than logging a generation failure (`app/actions/admin/{output,uploads}/controller.tsx`, `app/actions/lists/controller.tsx`, `app/actions/verwaltung/{pdf,report1,users-export,users-pdf}/controller.tsx`); customer tools forward Mastra's per-tool `abortSignal` to queries and `workflow-executor.ts`, which links `run.cancel()` (`app/actions/mastra/tools/customer-tools.ts`, `app/actions/mastra/workflow-executor.ts:102-185`); and browser cancellation now covers stale shell-dialog decisions, deferred undo/dropzone timers, `ListNameEdit`'s 409 flash timer, and cached prefetched frame bodies (`app/ui/dirty-form-guard.browser.tsx:233`, `app/ui/admin-row-delete-undo.browser.tsx`, `app/actions/lists/public/lists-sidebar-undo.browser.tsx`, `app/actions/admin/public/admin-uploads-dropzone.tsx:154-195`, `app/actions/lists/public/list-name-edit.tsx:59-78`, `app/assets/frame-response.browser.tsx:226-239,307-324`). Guards: `server-error-page.test.tsx`, `support-agent-controller.test.ts`, `resolve.test.ts`, `users-pdf/controller.test.ts`, `customer-tools.test.ts`, `dirty-form-guard.test.browser.tsx`, `list-name-edit.test.browser.tsx`, `admin-uploads-dropzone.test.browser.tsx`, and `frame-response.test.browser.ts`. Deliberate deviations unchanged (browser frame 5xx/non-HTML recovery card instead of fatal `run()` error; `app.ready()` only for HMR reload; Bun exact abort-reason guard).

**Re-validated (2026-12-29, §14 re-audit):** chapter 14 is unchanged at `9ab112e2` (md5 `dc8535147d6a7cb110ba8f3b21f0abdf`). App drift fixed in the same cancellation seams: support-agent read tools forward Mastra's `context.abortSignal` to `queryRow`/`queryRows` and check between direct/multi-step reads (`app/actions/mastra/tools/support-tools.ts`, guard `support-tools.test.ts`); the upload-new quota catch rethrows a request abort (`loadUploadQuota`, guard `uploadnew/controller.test.ts`); upload parser storage catches rethrow when `getRequestSignal()?.aborted` so parsing stops and `uploadFormData()` discards partial uploads (`app/middleware/{upload-files,uploads}.ts`); and `jsonBody()` rethrows a body-read abort instead of answering `400 Invalid JSON body` (`app/middleware/json-body.ts`, guard `json-body.test.ts`).

**Re-validated (2026-12-22, §03 audit):** against preview release `v0.0.20261221-main-9ab112e2` / source `9ab112e2` (`remix` 3.5.0; `@remix-run/fetch-router` 1.1.1, `@remix-run/node-fetch-server` 1.2.0, `@remix-run/render-middleware` 1.1.3). Chapter 03 changed twice since the `8c0f8106` audit: #12613 renamed §"Alternate runtimes: Bun and Workers" and dropped `Deno.serve`, and #12330 rewrote the §"The Web Request/Response contract" error sentence for `defaultHandler`/`errorHandler` (the `4d083615` → `9ab112e2` diff is that one paragraph; current md5 `4838278ec3e40965b68193e1a807b7ec`). Re-walked every section against the app seams; no production source change was needed (the #12330 adoption landed before this pass). Probed through the real app router: a throwing action middleware renders the app 500 through `serverError` with `X-Request-Id` and hardening headers, no message leak, one log; a throwing `defaultHandler` is caught and its response unwinds through router middleware; a throwing router middleware rejects without calling `errorHandler`; an aborted request skips `errorHandler` and `requestLogger()` emits one `status: 499`/`aborted: true` line. Anchors below re-pinned to `9ab112e2`: `server.ts:76-83` serve, `:106-151` shutdown (now also `closeAllSseChannels()` at `:118`), `server.bun.ts:31`/`:140` maintenance, `:91-102` fetch, `:131-176` shutdown; `hmr.ts`/`hmr.bun.ts` now both use `serve()` (no `http.createServer`); vendor `finalizeDirectResult()` at `router.ts:433-453`, `dispatchWithErrorHandler()` at `:457-474`, errorHandler option at `:216-234`, `fetch()` dispatch choice at `:944-946`; `responseReader` assignment at `request-listener.ts:1218`; `sse.ts` abort listener at `:197`, `subscribe()` at `:143`; agent-events cancel handlers at `:453-455`/`:544-546`. Added ordering notes for `crossOriginProtectionMiddleware()` (`root.ts:218`) and `frameRedirects()` (`:228`, outside `session()`).

**Re-validated (2027-01-02, §03 re-audit):** chapter 03 is unchanged at `9ab112e2` (md5 `4838278ec3e40965b68193e1a807b7ec`), so this pass covered app drift since 2026-12-22. Re-walked every section against the current seams: `createNewappRouter` + named `defaultHandler`/`errorHandler` (`app/router.ts:55-59`), Node `serve()`/`stop()` lifecycle and Bun `Bun.serve()` catch, client-address stamping, the stored `createMiddleware(...)` chain with `MiddlewareContext` + module augmentation, custom `requestId()`/`requestLogger()`, and `request.body`/`request.signal` cancellation (timeout, raw-SQL abort scope, SSE abort/cancel hooks, in-frame follow forwarding). No production source change was needed. The 2026-12-22/25/26 middleware additions (`flashUntilRead()`, `preserveFlashOnPrefetch()`) and related edits shifted the `root.ts` chain anchors from `session()` onward (including `viewportClass()`), so the root-chain anchors in this reference were re-pinned (see the ordering list below); `globalRateLimit()`'s FastResponse branch is now `global-rate-limit.ts:127-138` and the appointment mapping pair is `router.ts:128-129`. Probe through the real test router: an unmatched route reaches `notFound` with the router-middleware headers (`X-Request-Id`, CSP, hardening), logs one `http.request` line at 404, a suspicious incoming id is replaced, gzip wraps the HTML login document, and a static `public/fonts/fonts.css` response carries request id/CSP/hardening headers and is logged. Verified (2027-01-02): `typecheck` (both configs), `typecheck:unused`, `lint`, `format`, `knip`; targeted chapter-03 server suites 14 files / 19 suites / 80 tests pass.

**App server entry (2026-12-22):** `server.ts` starts through `serve()` from `@remix-run/node-fetch-server` (#12491), which creates the `createRequestListener` internally; the anchors below are `server.ts:76-83` and the shutdown block at `:106-151` (`stopSessionMaintenance()`, `closeAllSseChannels()`, drain, Mastra stop, asset/DB cleanup). `server.bun.ts` starts and stops the same session-maintenance sweep as the Node entry (`:31`, `:140`) and its own source plus `server.ts` are pinned by `app/middleware/session-maintenance-wiring.test.ts`.

**Context:** Changing the Node/Bun server entry, the root middleware chain (`app/middleware/root.ts`), or anything that reads `request.body` / `request.signal` or the typed `AppContext`.

### Problem

Guide 03 describes the portable path and the middleware contract, but this app assembles its own root chain in `app/middleware/root.ts` and its own boundary behavior in `server.ts`, `server.bun.ts`, and `app/utils/server-handler.ts`. Route/action failures are handled by the router's `errorHandler` (`serverError`); router-middleware throws and pre-shell render failures still reach the boundary's `onError`. Since #12491 the Node entry starts through `serve()`, which creates the `createRequestListener` internally. The app derives `AppContext` from a stored chain rather than the guide's inline `RouterContext<typeof router>`. This reference records those seams and the ordering rules the app depends on.

### Solution

#### `serve()` and `createRequestListener` options

- Since #12491, `server.ts:76-83` starts the app through `serve()`:

  ```ts
  const server = await serve({
    port,
    hostname: host,
    trustProxy: isHmr,
    ...(tls ? { tls } : {}),
    fetch: (request: Request, client: ClientAddress) => handleRequest(request, client.address),
    onError: handleServerError,
  })
  ```

  `serve()` creates the `createRequestListener` internally, so `trustProxy`, `onError`, and `protocol` keep their listener semantics. `tls: { key, cert }` replaces the former `https.createServer` branch; use conditional spread instead of `tls: undefined` under `exactOptionalPropertyTypes`. `await serve()` resolves after the socket is listening, so HMR `emitServerReady()` and the startup log stay after it.

- Guide §"createRequestListener". `host` and `protocol` pin the values used to build `request.url`; `trustProxy` trusts `Forwarded`/`X-Forwarded-*` (covered by `security-gotchas`); `onError(error)` logs and may return the response sent instead of the default `500`. When `host` or `protocol` is set, it takes precedence over trusted proxy headers (`node_modules/remix/src/node-fetch-server/README.md`).
- App seam: `server.ts:76-83` passes `trustProxy: isHmr` and `onError: handleServerError` to `serve()`; `onError` remains the Node boundary's 500 path. `createServerHandler` (`app/utils/server-handler.ts:118-127`) only stamps `X-Client-Ip` and calls `router.fetch` — it does **not** catch. `server.bun.ts:91-102` catches its own async rejection (and rewrites the trust-proxy origin for HMR via `rewriteTrustedProxyOrigin(request, isHmr)`, `app/utils/hmr-proxy-origin.ts:10-30`) because it bypasses `serve()`/`createRequestListener`. `trustProxy` is `true` only for the HMR dev proxy, never in production.

  `host` and `protocol` are intentionally unset: production serves TLS through `serve()`'s `tls` option and derives external links from `PUBLIC_ORIGIN` rather than the request Host; the dev HMR child is the only `trustProxy: true` caller and binds `127.0.0.1` (`hmr.ts:48`). Bun has no `trustProxy` option, so only its HMR child rewrites the URL from the proxy's `X-Forwarded-Proto`/`X-Forwarded-Host` (`rewriteTrustedProxyOrigin`). Do not enable `trustProxy` in production without a reverse proxy that overwrites `Forwarded`/`X-Forwarded-*`, or a client can spoof the protocol/host/address the app sees.

#### Server lifecycle: `stop()` / `stop(true)`

- `serve()` returns `{ port, hostname, url, protocol, pendingRequests, server, stop(), stop(true), closeIdleConnections(), ref(), unref() }`.
- App shutdown (`server.ts:106-151`): `stopSessionMaintenance()`, `closeAllSseChannels()`, then `await server.stop()` with a 10 s timer that calls `server.stop(true)`; a second signal calls `stop(true)` immediately. `server.bun.ts:131-176` mirrors the same shutdown order (session maintenance, close SSE channels, drain, Mastra workers, DB/assets cleanup).
- `stop()` already closes idle and zero-byte sockets, so the old manual `closeAllConnections()`/`closeIdleConnections()` drain is gone. Keep `assetServer.close()`/`closeAppDatabase()` after the drain, and still run cleanup if `stop()` rejects.
- `stop(true)` during a graceful `stop()` escalates and returns the same promise; it is safe as the timeout/second-signal path.
- `server.ts` and `server.bun.ts` call `setPendingRequestsSource(() => server.pendingRequests)` after start; `renderMetrics()` reads it lazily as `http_server_pending_requests`. That is the server-handle gauge; `http_requests_in_flight` remains the middleware-observed gauge.
- `hmr.ts:29-40` and `hmr.bun.ts:31-42` both run their loopback dev proxy through `serve()` from `remix/node-fetch-server` (no `http.createServer()`/`createRequestListener` left): they bind `127.0.0.1`, serve the runner's HMR EventSource before the readiness/503 gate, and spawn the child with `HOST: '127.0.0.1'`. `server.bun.ts` keeps `Bun.serve()` (plus `rewriteTrustedProxyOrigin` for the proxy's forwarded headers).
- Guard: `server-startup.test.ts` spawns `server.ts` (Node) or `server.bun.ts` (Bun) with `PORT=0`, `HOST=127.0.0.1`, `NODE_ENV=test`, parses `Server listening on http://127.0.0.1:<port>`, GETs `/` for 200, sends SIGTERM, and asserts exit 0 plus `[shutdown] SIGTERM: draining connections`; each runtime case skips under the other.

#### The `(request, client)` second argument and the low-level exports

- Guide §"createRequestListener". The handler receives `client: ClientAddress` with `address`, `family` (`IPv4` | `IPv6`), and `port` (installed `node-fetch-server/src/lib/fetch-handler.ts`).
- App seam: `server.ts:76-83`'s `serve()` `fetch` callback imports `type ClientAddress` and uses only `client.address`; `serve()` delegates to `createRequestListener`, so the value is still the TCP-socket address unless `trustProxy` is on. `createServerHandler` stamps it as `X-Client-Ip` before `router.fetch` (`app/utils/server-handler.ts:118-127`), which `app/utils/request-ip.ts` (`connectionIp`, `sourceIp`) and the rate limiter read. `server.bun.ts:91-102` mirrors the same contract from Bun's `runtime.requestIP(request)?.address` (and rewrites the HMR origin at `:95`) because it never goes through `serve()`/`createRequestListener`. If you add client-address-dependent middleware, consume `X-Client-Ip` (the boundary already set it) rather than re-deriving it from arbitrary headers.
- The same package also exports the low-level `createRequest(req, res, options)` and `sendResponse(res, response)` (node-fetch-server README, "Low-level API"). This app has no caller (grep `createRequest(`/`sendResponse(` is empty) and no reason to add one: `serve()` already covers the flow, and the app needs the URL construction and `onError` behavior that live in `server.ts`.

#### `compression()`: negotiation, guards, and the before-`staticFiles()` rule

- Guide §"Middleware ordering" and §"Common middleware: form-data, render, static files, compression, logging" state the ordering rule: a response wrapper must run before the early response it should wrap, so `compression()` must precede `staticFiles()`. The middleware negotiates `br`, `gzip`, `deflate` from `Accept-Encoding` and skips already-compressed responses, responses that advertise range support (`Accept-Ranges: bytes`), non-compressible MIME types, and bodies below the threshold (default 1024 bytes, enforced only when `Content-Length` is present) — see `node_modules/remix/src/compression-middleware/README.md`.
- App seam: the root chain follows the guide — `securityHeaders()` → `csp()` → `apiJsonErrors()` → `compression()` → `staticFiles('./public', { index: false, cacheControl: … })` (`app/middleware/root.ts:171-203`). The vendor `csp()` sits between them so static responses still get the policy/nonce; `securityHeaders()` owns the non-CSP hardening headers and cache policy. Consequences: static responses are wrapped by `securityHeaders()`, `csp()`, and `compression()`; `.woff2` files are skipped by the already-compressed MIME guard, and `fonts.css` (`public/fonts/fonts.css`) is text but at ~495 bytes it is below the default 1024-byte threshold, so the current file is **not** actually compressed. Raise the file above the threshold or pass `compression({ threshold })` before relying on compressing it. Requests that reach actions are also wrapped, because `compression()` sits before the session/database/render stack. Keep `compression()` above `staticFiles()` if you add large static text. The app uses the default compression options; `app/middleware/compression.test.ts` proves a real HTML response comes back `Content-Encoding: gzip` and gunzips to the document.

#### `FastResponse` and the middleware stack (2026-12-08)

`FastResponse` (#12510) is only written directly by Node's `serve()`; `Bun.serve()` rejects the wrapper. The app uses it for PDF attachments (`app/utils/pdf-utils.ts`) and `/metrics` (`app/actions/metrics/controller.tsx`) through `app/utils/fast-response.ts` (`fastResponse()` / `isFastResponse()`; the cast bridges Bun's `Response.textStream` augmentation). Any outer middleware that rebuilds a response would materialize the wrapper:

- `requestId()` (`app/middleware/request-id.ts:38-50`), `securityHeaders()`, and `globalRateLimit()` (`app/middleware/global-rate-limit.ts:127-138`) set their headers on `FastResponse.headers` in place and return the same response. `globalRateLimit()` used to rebuild every downstream response; that materialized `/metrics` and PDF wrappers whenever the limiter ran (it is skipped only under `isTest`).
- `csp()` is configured with `filter: (response) => !isFastResponse(response)`; the inner `fastResponseCsp()` stamps the enforced + report-only policies in place.
- `compression()` leaves the wrapper alone: metrics sets `Cache-Control: no-transform`, and PDF is non-compressible.
- `session()` rebuilds only when it appends `Set-Cookie`. `/metrics` is bearer-token-only, so the root chain wraps `session()`, `loadAuth()`, and `skipCsrf()` in `exceptMetrics()` to avoid minting a session (and rebuilding the response) on every scrape. Auth-dependent routes keep the normal chain.
- `server.bun.ts` materializes the wrapper with `toBunCompatibleResponse()` (`app/utils/bun-response.ts`) before `Bun.serve()`.

Guards: `app/utils/{pdf-utils,bun-response}.test.ts`, `app/middleware/global-rate-limit.test.ts` (keeps `instanceof FastResponse` and stamps rate-limit headers in place), `app/actions/metrics/controller.test.ts` (asserts `instanceof FastResponse`, CSP, request id, and no `Set-Cookie`), the PDF download route test in `app/actions/lists/controller.test.ts`, and `server-startup.test.ts` under both Node and Bun. Keep the `FastResponse` construction at the route helper, not at the server boundary: by then the body is already a native stream.

#### Conditional middleware without losing context typing

Wrapping a context-providing middleware in a plain `Middleware` erases its context-transform type, so `context.session` / `context.auth` disappear from downstream controllers. Generic over the middleware's call signature and return `M` so the transform survives:

```ts
type MiddlewareHandler = (
  context: Parameters<Middleware>[0],
  next: Parameters<Middleware>[1],
) => ReturnType<Middleware>

function exceptPath<M extends MiddlewareHandler>(middleware: M, path: string): M {
  return ((context, next) =>
    context.url.pathname === path ? next() : middleware(context, next)) as M
}
```

`exceptMetrics()` in `app/middleware/root.ts` uses this to skip `session()`, `loadAuth()`, and `skipCsrf()` for `/metrics`. Do not type the parameter as `Middleware` — its default transform is `readonly []`, and returning it drops the `Session`/`Auth` keys from `AppContext`; `Middleware<any>` also fails the repo's `no-explicit-any` lint. Typecheck is the guard.

#### `logger()` and `context.logger(...)`

- Guide §"Common middleware: form-data, render, static files, compression, logging": `logger()` logs the request and downstream response and provides `context.logger(...)`; put it first so early responses and `404`s are logged. The logger README documents the token `format` option, `colors`, a custom `log`, and `context.get(Logger)`.
- `app/utils/log-redaction.ts` (`redactSensitivePath()` derived from the auth routes) redacts the raw `/auth/verify/:token` and `/auth/forgotten/:token` path segments in `requestLogger()` (`app/middleware/root.ts`), `globalRateLimit()` (`app/middleware/global-rate-limit.ts`), and CSP-report `document`/`blocked`/`source` URLs (`app/actions/csp-reports/controller.tsx`); token-bearing paths must never reach access/rate-limit logs (`log-redaction.test.ts`, `root.test.ts`, `csp-reports/controller.test.ts`).
- App seam: the app does not install the vendor `logger()` middleware; it implements `requestLogger()` directly (`app/middleware/root.ts:67-147`), typed with the vendor `Logger` key and `LoggerFunction` so `context.logger` still works. It sits second (`root.ts:170`, right after `requestId()` so `context.get(RequestId)` is available) and before every responder, so static files, early 429/401/403/404 responses, and thrown failures are logged. Each non-asset request emits one structured JSON `http.request` line (successful `/assets/` requests are skipped; failing assets are logged), carries the request id, method, redacted pathname (never query), status, duration, trusted client IP, and resolved user id, and feeds `recordHttpRequest`/`recordRequestStart` for `/metrics`. Structured JSON passed to `context.logger` keeps its fields (it is parsed and merged with `request_id`); other strings become `app.log` lines. When downstream work rejects because `context.request.signal` aborted, `requestLogger()` still emits its one access line, but at `status: 499`, `level: 'info'`, and `aborted: true` with no `error` field, and records the 499 metric — normal client disconnects are cancellation, not 500 failures (`app/middleware/root.test.ts`).
- `context.logger?.(...)` / `logEvent(context.logger, ...)` is this app's standard failure logging in controllers (19 calls, e.g. `logEvent` at `app/actions/lists/controller.tsx:315` and `app/actions/auth/controller.tsx:317`, plus direct optional calls such as `app/actions/verwaltung/offering-configs/controller.tsx:494`). Use `logEvent` or the optional call in controllers rather than `console.error` so the structured line and request id are preserved; the property comes from `requestLogger()`.
- `requestId()` (`app/middleware/request-id.ts:27-51`) stores the id on the `RequestId` context key, not a Request-keyed WeakMap: `requestTimeout()` replaces `context.request` with a signal-injecting `Request`, so downstream readers (`apiJsonErrors()` and `requestLogger()`) read `context.get(RequestId)` and keep the same id. `api-errors.test.ts` pins the `/api/*` JSON 500 body's `requestId` with `requestTimeout()` in the chain.

#### Router defaultHandler and errorHandler (guide 02/03/14, #12330)

- `app/router.ts:55-59` passes named handlers instead of inline lambdas: `defaultHandler: notFound` from `app/ui/not-found-page.tsx:73-79` and `errorHandler: serverError` from `app/ui/server-error-page.tsx:85-94`. Each types only the context properties it reads (`headers`/`render`, plus `url` for the API-path check and `request` for the abort-signal check), avoiding the `AppContext` circularity guide 14 warns about; `createRouter()`'s `NoInfer` stored-handler type keeps missing middleware context a type error.
- `notFound` preserves the response contract: `Accept` containing `application/json` gets `Response.json({ error: 'Not Found' }, { status: 404 })`; otherwise `render` renders the `Layout` document or the `NotFoundPanel` fragment for `X-Remix-Frame: true`.
- `serverError` runs inside router middleware (after `render()`, before `json()`/terminal dispatch) for throws from route actions, action middleware, `defaultHandler`, and custom matchers. It renders `ServerErrorPage` (500 document) or `ServerErrorPanel` (500 fragment for `X-Remix-Frame: true`), logs the thrown value once with `console.error`, and keeps the response inside the normal middleware unwind so `securityHeaders()`/`csp()`/`compression()`/`session()` apply. `/api/*` failures are rethrown so `apiJsonErrors()` stays the single owner of their JSON 500 body, request id, and `api.request_failed` log line.
- Errors from router middleware (including `render()` shell failures) never reach `errorHandler`; they still reject `router.fetch()` to `handleServerError()` (Node) or `server.bun.ts`'s catch and `renderServerError()`. Aborts skip `errorHandler` via the router's original-request abort check; `serverError()` additionally rethrows when the current `context.request.signal.aborted` because `requestTimeout()` can abort the combined signal after answering 504, and errors thrown by `serverError` itself also propagate to the server boundary. The browser frame resolver still converts any 5xx response to its in-slot recovery card (`app/assets/frame-response.browser.tsx`); an SSR-resolved frame (`render()` internal subrequest) renders the 500 fragment inline.
- Guards: `app/ui/server-error-page.test.tsx` (document, direct frame fragment, SSR frame fragment, `/api/*` JSON passthrough, router-middleware non-catch), `app/router.test.ts` unmatched 404s, `app/middleware/api-errors.test.ts`, and `app/utils/server-boundary.test.tsx`.
- Fetch-router anchors at `9ab112e2`: `RouterOptions.defaultHandler` / `errorHandler` (`fetch-router/src/lib/router.ts:211-234`, `NoInfer`), `noMatchHandler` fallback (`:264-266`), unmatched routes call `defaultHandler(context)` at `:566`/`:641`; `dispatchWithErrorHandler()` (`:457-474`) runs `throwIfRequestAborted(signal)` before `errorHandler` and catches sync/async dispatch; `dispatchWithRouterMiddleware()` wraps `dispatchRoute` with it (`:707-713`); `fetch()` selects `dispatchWithRouterMiddleware()` whenever `errorHandler` is configured even without router middleware (`:944-946`). The 2026-12-22 probe confirmed all four branches (action middleware/defaultHandler caught, router middleware rejects, abort skips errorHandler and logs 499).

#### Middleware scopes and ordering rules

- Guide §"Middleware ordering". Three scopes: router middleware (before route matching, every request), controller middleware (direct actions of one controller), and action middleware (one action); the full order is router, then controller, then action, then handler. Choose order by dependency and wrapping: provider before consumer, response-wrapper before the early response it wraps, work after a fast path that does not need it.
- App chain: `createNewappMiddleware(cookie, storage)` in `app/middleware/root.ts:167-273` is the single router middleware tuple, built with `createMiddleware(...)` so its type survives. Order-dependent pairs the app relies on:
  - `requestId()` before `requestLogger()` (`:169`–`:170`) so the logger reads `context.get(RequestId)`; both precede every responder.
  - `securityHeaders()` before `csp()`, `compression()`, and `staticFiles()` so static responses still carry the hardening headers and the CSP (`:171`–`:203`). `csp()` must come after `securityHeaders()` (it owns the nonce/policy) and before `compression()`/`staticFiles()` so those responses are stamped. `fastResponseCsp()` runs immediately inside `csp()` for the FastResponse direct-write path. `apiJsonErrors()` sits inside them (`:189`) so `/api/*` 500s get the hardening headers/CSP and stay inside the logger/metrics.
  - `compression()` (`:190`) comes before `staticFiles()` (`:198`) and before `globalRateLimit()` (`:204`) so the 429 page and static text are wrapped.
  - `globalRateLimit()` before `requestTimeout()` and `queryAbortScope()`; `requestTimeout()` (`:214`) must precede `queryAbortScope()` (`:221`) so the abort scope stores the combined client/deadline signal.
  - `crossOriginProtectionMiddleware()` (`:218`) runs after `requestTimeout()` and before `queryAbortScope()`, `session()`, and `uploadFormData()`, rejecting unsafe cross-origin browser requests before abort scopes, session storage, and body parsing; the later `skipCsrf()`/`csrf()` layer remains the synchronizer-token/origin defense in depth (`app/middleware/skip-csrf.ts`).
  - `frameRedirects()` (`:228`) must stay outside `session()` (`:233`) so an in-frame PRG follow re-enters the stack after the outer session's flash is stored; the follow request forwards `context.request.signal` and `X-Client-Ip` (`app/middleware/frame-redirect.ts:91-109`).
  - `session(cookie, storage)` (`:233`) before `flashUntilRead()` (`:237`), `preserveFlashOnPrefetch()` (`:240`), `viewportClass()` (`:244`, writes the session), `asyncContext()` (`:245`), `loadDatabase()` (`:246`), `loadAuth()` (`:247`), and `skipCsrf()` (`:257`). `session`, `flashUntilRead`, `preserveFlashOnPrefetch`, `loadAuth`, and `skipCsrf` are wrapped in `exceptMetrics()` so `/metrics` stays sessionless.
  - `loadDatabase()` before `loadAuth()` (`:246` vs `:247`); `loadAuth` calls `context.get(databaseContext)` and throws `Expected database middleware before session auth scheme` if the DB was not set first (`app/middleware/auth.ts`).
  - `uploadClaimScope()`/`uploadFilesScope()` before `uploadFormData()` (`:249`/`:253` vs `:254`), and `uploadFormData()` before `methodOverride()` (`:255`), matching guide §"Common middleware: form-data, render, static files, compression, logging".
  - `methodOverride()` before `jsonBody()` and `skipCsrf()`; `skipCsrf()` must stay after `uploadFormData()` because `csrf()` reads the token from `context.get(FormData)`. The upload middleware itself performs pre-parse 401/403 checks because auth and request context now run earlier (`:229`–`:254`).
  - `asyncContext()` (`:245`) before any middleware that reads ambient context (`getContext()`), including `loadAuth`/`uploadFormData`.
  - `loadAssetEntry()` (`:258`) after CSRF and before `render({ assets: assetServer, onError: reportRenderError })` (`:263`–`:268`); `render` follows middleware that may answer without rendering. `adminAreaBoundary()` (`:270`) runs after `render()` so the 403 page has a renderer and CSP nonce; `json()` is last (`:271`).
- Controller- and action-scope details are in `references/remix-controllers/controllers-and-context.md`: `createController(..., { middleware })` merges only into direct leaves, and the per-action object form is `{ middleware, handler }`.
- Controller middleware does **not** flow into a controller mapped for a nested route map. `app/router.ts` maps each nested map separately, and every guarded subcontroller carries its own guard (e.g. `routes.admin.chatlog.fragments` → `adminChatlogFragments` with `[requireAuth(), requireAdmin()]`, and `routes.admin.webhookRequests.events` → `adminWebhookRequestsEvents` with `[requireAdminSseAuth()]`). Do not move a guard to a parent map and assume nested leaves inherit it.

#### `RouterContext<typeof router>` vs this app's `MiddlewareContext` factory

- Guide §"Typed request context" shows `type AppContext = RouterContext<typeof router>` followed by `declare module "remix" { interface RouterTypes { context: AppContext } }`, which works when the middleware chain is an inline array on the `createRouter(...)` call. The same section splits the cases: inline arrays use `RouterContext`; a reusable or stored chain uses `createMiddleware(...)` plus `MiddlewareContext<typeof middleware>` (also `node_modules/remix/src/fetch-router/README.md` §"Typed Context Contracts").
- App seam: this app stores the chain in a factory, so `AppContext = MiddlewareContext<ReturnType<typeof createNewappMiddleware>>` (`app/types/context.ts`), and `app/router.ts` still performs the module augmentation (`declare module 'remix' { interface RouterTypes { context: AppContext } }`). Do not simplify to `RouterContext<typeof router>` without inlining the whole chain: the factory split is what keeps `app/types/context.ts` from importing `router.ts` and closing the `router.ts → controllers → context.ts → router.ts` cycle documented in `references/remix-controllers/controllers-and-context.md`. Apps with multiple routers should pass explicit context types instead of the app-wide default (guide §"Typed request context"); this app has one router factory and relies on the global augmentation.

#### `request.body` / `ReadableStream` and `request.signal`

- Guide §"The Web Request/Response contract": bodies stay Web streams, actions can read `request.body`, return a `Response` backed by a `ReadableStream`, and observe cancellation through `request.signal`.
- App seams:
  - Stream body with a cap: `app/middleware/json-body.ts` reads `context.request.body?.getReader()`, accumulates chunks, and calls `reader.cancel()` when the byte cap would be exceeded (chunked or unknown-length requests); it uses `Content-Length`/`Transfer-Encoding` to choose the cheap path.
  - Cancellation: `app/utils/sse.ts:197` registers `request.signal.addEventListener('abort', ...)` to drop the subscriber and close the stream when the client disconnects (`subscribe()` at `:143`, stream at `:157`, heartbeat at `:179`, `cancel()` at `:207`); `app/actions/agent-events/controller.tsx:317` checks the stream scope's `signal.aborted` inside a stream loop; `app/middleware/frame-redirect.ts:94-109` forwards `signal: context.request.signal` into the internal `context.router.fetch`.
  - **A cancelled response body is a second cleanup path, not only an abort.** Since remix #12190 `remix/fetch-router` cancels the body of a response that nothing will read after an abort; #12446 replaced the old racing (`raceRequestAbort()`/`AbortRace`) with cooperative boundary checks: `throwIfRequestAborted()` (`fetch-router/src/lib/request-abort.ts:12-19`) cancels a concrete unread/late `Response` and throws the abort reason, while `getRejectionReason()` (`:29-31`) prefers the abort reason over the work's own error. #12447 removed the old Promise-body follower (`cancelUnreadResponse()`): direct `return next()`, async no-return, and synchronous-return middleware now take the `signal.aborted ? settleAndCheckAbort(nextPromise) : nextPromise` path in `runMiddleware()` (`middleware.ts:133-268`; helper `settleAndCheckAbort` at `:142-152`), so the router waits for downstream work before rejecting. `runMiddleware()` checks before each layer and when work settles (`:158`, `:164`, `:188`, `:208`, `:239`, `:245`, `:260`); `finalizeDirectResult()` does the same for the direct handler (`router.ts:433-453`). Since #12531, `cancelAbandonedResponse()` (`middleware.ts:113-131`) cancels a downstream response body when a middleware throws after `next()` or returns a replacement after an abort. `createRequestListener` cancels the response reader when the HTTP response closes (`RequestLifecycle.responseReader` is assigned in `node-fetch-server/src/lib/request-listener.ts:1218` and cancelled in `node-fetch-server/src/lib/request-abort.ts:95-96`). A server `ReadableStream` needs an underlying `cancel()` hook for this: `createAbortScope()` (`app/utils/agent-sse.ts:80`) links the request signal to a stream-local controller whose `abort()`/`cleanup()` are idempotent, and `createRunSignal()` (`:121`) adds the whole-run timeout and the same `abort()`. The app wires it into every SSE source: `app/utils/sse.ts:143` (`subscribe`, abort handler at `:197`, `cancel()` at `:207`), `app/utils/agent-sse.ts:160` (`sseRunResponse()`, which all six chat streams in `app/utils/agent-chat.ts` and `app/utils/agent-chat-durable.ts` open through, so the hook cannot be forgotten — abort the agent run, clear the timeout/listener; a cancelled durable stream must not record an ownership row), and `app/actions/agent-events/controller.tsx:453-455,544-546` (cancel handlers call `scope.abort()`/`scope.cleanup()`). `cancel()` must tolerate a racing abort: closing an already-cancelled controller throws (use `safeClose`) and a second `clearInterval`/`removeEventListener` must be harmless. Guards: `app/utils/sse.test.ts`, `app/utils/agent-sse.test.ts`, `app/utils/agent-chat-cancel.test.ts`, `app/actions/agent-events/controller.test.ts`.
  - Use `context.request.signal` (the original request), not a fresh `AbortController`, for disconnect-driven cleanup. An abort during a handler surfaces as a `router.fetch` rejection whose reason is the signal reason (since #12446, once the handler settles — the router no longer races it, so pass the signal into the work that should stop). `server.bun.ts`'s `fetch` catch suppresses logging for exactly `request.signal.aborted && error === request.signal.reason`. The Node listener needs no equivalent: its two-argument branch returns before `onError` when `lifecycle.isAbortError(error)` (installed `request-listener.ts:176`), and `sendResponseForRequest` skips a response whose request aborted (`:227`). So an abort during the handler does not reach `onError` in either entry; the Bun suppression only covers a runtime that bypasses `createRequestListener`. `requestLogger()` sits before `render()` and classifies that same cooperative rejection as `status: 499`/`info`/`aborted: true`. For a pre-shell render failure, `render({ onError: reportRenderError })` reports and marks the Error object; `handleServerError()` (Node) and the Bun catch call `reportServerError()`, which consumes the marker so the 500 card is still returned with exactly one log line (`app/utils/render-errors.ts`; `app/utils/server-boundary.test.tsx`).
  - **Request deadline:** `app/middleware/request-timeout.ts` (root chain, after `globalRateLimit` and before `session`) is opt-in via `REQUEST_TIMEOUT_MS`. It replaces `context.request` with `AbortSignal.any([request.signal, timeout])`, races `next()` against the deadline (504 + cancels a late body), and skips SSE (`Accept: text/event-stream` or `X-Sse-Request: 1`). Keep deadlines in middleware — since #12446 the router no longer races layers against the signal, so downstream work must observe it to stop. Replacing `context.request` does not lose the request id because `requestId()` stores it on the `RequestId` context key (`app/middleware/request-id.ts:36`) and `apiJsonErrors()`/`requestLogger()` read it through `context.get(RequestId)`; `api-errors.test.ts` pins the `/api/*` JSON error body's `requestId` with `requestTimeout()` installed. The Hermes sends (`app/actions/admin/webhook-requests/controller.tsx`, `app/actions/app-webhook/controller.tsx`) combine their 3 s timeout with `context.request.signal` and record `aborted` rather than `error` when the caller disconnects.
  - **Raw SQL reads get the request signal through an `AsyncLocalStorage` scope.** `queryAbortScope()` in the root chain runs immediately after `requestTimeout()`, so it stores the combined client/deadline signal (`context.request.signal`) rather than only the original request signal. `queryRows()`/`queryRow()` read that signal and call `throwIfAborted()` before `db.exec()` and again after the query settles. The helper must not race the query promise: `@remix-run/data-table-postgres` exposes no query-cancellation hook, and rejecting a wrapped query inside `db.transaction()` could let rollback run on the same client while the query is still executing. The checkpoints keep transaction commands ordered; the already-started query remains bounded by the pool's `statement_timeout: 30000`. Direct `db.exec()` calls are not automatic — use `queryRows`/`queryRow` for abort-aware reads, or pass `{ signal }` explicitly outside a request. Guards: `app/data/rows.test.ts` proves the first read starts, the abort rejects once it settles, and a second read never starts; `app/middleware/query-abort.test.ts` proves the scope reaches a router handler; `app/middleware/request-timeout.test.ts` pins the router-level "cleanup completes before rejection" ordering.

### When to Use

- Editing `server.ts`, `server.bun.ts`, or `app/utils/server-handler.ts`: host/protocol, the `(request, client)` client address, or where the 500 response is produced (router `errorHandler` vs server boundary `onError`).
- Changing the root middleware order in `app/middleware/root.ts`, especially `compression()` vs `staticFiles()`, or adding a provider/consumer pair.
- Reading `context.logger` in a controller, or wiring and altering the logger.
- Deriving or augmenting `AppContext` and deciding between `RouterContext` and `MiddlewareContext`.
- Handling a streaming response or client disconnects through `request.body` / `request.signal`, or returning a server `ReadableStream` (SSE): add a `cancel()` hook that aborts the producer and clears timers/listeners, and prove it by cancelling the response body in a test (aborting the request alone does not exercise `cancel()`).
- Adding or changing raw database reads: use `queryRows()`/`queryRow()` so the request's abort signal refuses new reads and rejects after the in-flight query settles. Do not add a `Promise.race(query, abort)` wrapper around a driver that cannot cancel the query, and keep `queryAbortScope()` after `requestTimeout()`.

### Reference

- `app/middleware/root.ts` — root chain; `app/types/context.ts` — `AppContext`; `app/router.ts` — module augmentation.
- `app/middleware/request-id.ts`, `app/middleware/api-errors.ts`, `app/middleware/global-rate-limit.ts` — request-id context key, API JSON error boundary, FastResponse-safe limiter.
- `app/middleware/query-abort.ts`, `app/utils/request-signal.ts`, `app/data/rows.ts` — request-scoped abort signal and raw-read checkpoints.
- `server.ts`, `server.bun.ts`, `app/utils/server-handler.ts`, `app/utils/request-ip.ts` — runtime boundary and client IP.
- Installed vendor docs: `node_modules/remix/src/node-fetch-server/README.md`, `node_modules/remix/src/compression-middleware/README.md`, `node_modules/remix/src/logger-middleware/README.md`; source types `node_modules/.pnpm/@remix-run+node-fetch-server@*/node_modules/@remix-run/node-fetch-server/src/lib/fetch-handler.ts`.
