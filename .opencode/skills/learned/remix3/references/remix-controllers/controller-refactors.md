# Controller Consolidation and Error-Handling Tests

Consolidated from: `controller-consolidation.md`, `error-centralization-tests.md`. Each section keeps the original app seams and traps; vendor API detail stays in the installed guides and package READMEs.

## Controller Consolidation (Mechanical Process)

### What This Covers

Merging flat kebab-case controller directories into a parent `controller.tsx` as named exports. Read this when `remix doctor` warns "does not match any route map", when related logic is scattered across many small directories, or when a consolidation must not break imports/tests.

### Problem

Flat kebab-case controller directories (`app/actions/auth-login/controller.tsx`, `app/actions/admin-chatlog/`) work correctly but produce `remix doctor` "does not match any route map" warnings and scatter related logic across many directories. Consolidating sub-route controllers into the parent's `controller.tsx` as named exports requires handling naming conflicts, import deduplication, type exports, and router updates.

#### Step 1: Plan the consolidation

Identify which flat dirs map to which parent:

```
Flat dir              Route key              Parent dir
auth-login/           routes.auth.login      auth/
admin-chatlog/        routes.admin.chatlog   admin/
admin-offerings/      routes.verwaltung.offerings  verwaltung/
agent/                routes.ai.agent        ai/
```

Count total lines of all source controllers to anticipate file size.

#### Step 2: Identify naming conflicts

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

#### Step 3: Merge imports

Collect all imports from source files by category (remix, app modules, UI), deduplicate. Remove UI-only imports (`Handle`, `css`, `theme`, page components) if extracting pages to `pages.tsx`.

#### Step 4: Check for external type consumers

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

#### Step 5: Convert defaults to named exports

```typescript
// Before (in separate files):
export default createController(routes.auth.login, { ... })  // auth-login/controller.tsx
export default createController(routes.auth.register, { ... }) // auth-register/controller.tsx

// After (in parent controller.tsx):
export const authLogin = createController(routes.auth.login, { ... })
export const authRegister = createController(routes.auth.register, { ... })
```

The parent route keeps its default export only if it's the only one (otherwise all become named).

#### Step 6: Update router.ts

Replace individual imports with a single consolidated import:

```typescript
// Before:
import loginController from './actions/auth-login/controller.tsx'
import registerController from './actions/auth-register/controller.tsx'

// After:
import { authLogin, authRegister } from './actions/auth/controller.tsx'
```

Update all route mappings to use the new names.

#### Step 7: Delete flat directories and relocate tests

```bash
git rm -r app/actions/auth-login/

# Restore test files to new location:
git show HEAD:app/actions/auth-login/controller.test.ts > app/actions/auth/auth-login.test.ts
```

#### Step 8: Extract page components (if applicable)

If controllers have inline page components (common for auth, uncommon for admin), extract them to `pages.tsx`:

```typescript
// controller.tsx:
import { LoginPage } from './pages.tsx'

// pages.tsx:
export function LoginPage(handle: Handle<LoginPageProps>) { ... }
```

UI-only imports (`Handle`, `css`, `theme`, page building blocks) move to `pages.tsx`; business logic imports stay in `controller.tsx`.

#### Step 9: Verify

```bash
npm run typecheck    # catches missing imports, wrong type names
npm run lint         # catches const/let issues
```

#### Step 10: Understand remix doctor false warnings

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

## Middleware Error Centralization Test Shift

### What This Covers

Why existing tests break (in non-obvious ways) when error handling moves from individual controllers into shared middleware. Read this when centralizing body parsing, validation, or auth into middleware and tests unexpectedly fail.

### Problem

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

### Solutions

##### 1. Guard against undefined body in controllers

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

##### 2. Check test assertions against middleware-level responses

Tests that send invalid payloads now hit middleware, not the controller. Update assertions:

```ts
// ❌ Before — test checked controller-specific response
assert.equal(response.status, 422) // controller-level error

// ✅ After — middleware returns its own status
assert.equal(response.status, 400) // middleware-level error
```

##### 3. Keep defense-in-depth for streaming/chunked bodies

`Content-Length` is not present in chunked transfer encoding. Middleware that checks `Content-Length` for size limits can be bypassed. If controllers have existing post-parse size checks, keep them as defense-in-depth:

```ts
// Middleware: checks Content-Length (can be bypassed with chunked)
if (contentLength > maxSize) return 413

// Controller: re-checks serialized size (defense-in-depth)
let serialized = JSON.stringify(body)
if (serialized.length > MAX_SIZE) return 413 // keep this
```

##### 4. Update tests that check Content-Type rejection

Tests that send non-JSON Content-Type expecting controller-level rejection must be updated when middleware handles it:

```ts
// ❌ Before — controller checked Content-Type, returned 400
await POST('/webhook', { headers: { 'Content-Type': 'text/plain' } })
assert.equal(response.status, 400)

// ✅ After — middleware skips parse, controller returns 400
// OR middleware rejects earlier with different format
```
