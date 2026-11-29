# Architecture fitness tests (invariants the type system can't enforce)

**Extracted:** 2026-11-29

**Context:** Several app conventions are enforced by prose only — the route
contract's mutation→GET twin rule, the `app/data` leaf direction, and the
single-source navigation labels. Each now has a server-side test under `app/`,
run by the `test:server` leg, that derives its universe from source instead of a
hand-maintained list.

## Problem

An invariant stated only in a comment or in `AGENTS.md` compiles, passes
`remix doctor`, and fails silently the first time someone adds the next route,
import, or nav entry. The route contract is the concrete case: a frame-targeted
form commits its action path as the frame `src` (see
`remix3-frame-cliententry/frame-form-action-get-route.md`), so every mutation
route needs a same-path GET twin. The app had 13 `*Resolve` routes added
one-by-one with a prose comment per site, and four `verwaltung.offerings` paths
(`PUT`/`DELETE /:id`, `POST /config`, `POST /week`) were still missing theirs — a
reload of a saved offering 404'd.

## The tests and what each owns

| Test | Invariant | Failure it prevents |
| --- | --- | --- |
| `app/route-contract.test.ts` | Every unsafe leaf (POST/PUT/PATCH/DELETE) has a same-path GET/ANY leaf or a self-cleaning exemption; each method+path pair is registered once; nav entries point at registered GET routes; breadcrumb labels key real paths | A mutation path that 404s on a frame reload; a shadowed duplicate route; a sidebar link that 404s |
| `app/layering.test.ts` | `app/data` never imports `ui`/`actions`/`middleware`/`router`; `ui` and `assets` reach action code only through `public/`; `utils` ↛ `ui`; middleware ↛ `actions`/`router` | An inverted dependency that only fails at asset-build time (or creates the `AppContext` cycle) |
| navigation registry (in `route-contract.test.ts`) | Sidebar label == breadcrumb label for the same href; unique nav ids; label keys are real routes or parent paths | A renamed page whose breadcrumb silently keeps the old wording |

The layering scan covers 460 modules / ~1,840 relative imports in ~30 ms; none of
the three needs a database, though the global test setup still runs.

## The shape that works here

1. **Derive the universe, never list it.** `collectLeaves({ ...routes, legal, system })`
   walks the runtime route tree (duck-typed on `.method` + `.pattern.source`); the
   layering test walks `app/` and resolves every relative specifier; the nav test
   reads `ADMIN_NAV_GROUPS`/`ROUTE_LABELS`. A hand list rots the same way the
   comments did.
2. **Self-cleaning exemptions.** An exemption may survive only while it is still
   true: the test fails if the key no longer exists, is no longer a mutation, or
   has gained a GET twin. That makes the table living documentation instead of a
   suppression list.
3. **Classify exemptions by transport, not convenience.** The only honest reason a
   mutation path needs no renderable twin is that the frame never commits it — see
   the taxonomy below. A reason must be re-checkable (name the file or mechanism).
4. **Guard the scan against silent no-ops.** The layering test asserts
   `files >= 400` / `edges >= 1500`, so a broken walker or regex cannot pass every
   rule vacuously.
5. **Make the message name the offender.** `assert.deepEqual(violations, [], msg)`
   replaces the diff with `msg`, so embed the list (`POST /x (key)`,
   `app/data/a.ts -> app/ui/b.tsx`).
6. **Prove the test bites** before declaring it done: inject the violation,
   confirm the named failure, revert. Do this for every new fitness test.

## Transport taxonomy for route-contract exemptions

| Kind | Evidence at the call site | Why no GET twin |
| --- | --- | --- |
| `native-form` | plain `<form method="POST">`, `data-rmx-document`, or JS `form.submit()` — **no `data-rmx-target`** | the browser performs a document POST; the PRG redirect sets the next address |
| `client-fetch` | `fetch`/`sendBeacon`/`EventSource` in a clientEntry | the action path is never an address |
| `machine-endpoint` | JSON/token/webhook/CSP-report response | never rendered as a page |
| `no-submit-site` | no reference in `app/ui`/`app/assets` | nothing can commit the path; flag it for deletion |

The reliable signal is the form's **`data-rmx-target`**: only an intercepted form
commit sets `topFrame.src` to the action path (`component/src/runtime/frame.ts`,
`getSourceElementNavigation`).

## Resolver drift guard (SSR equivalence)

A resolver that re-implements `index`'s query parsing drifts silently. Two habits:

- **One renderer per grid.** Extract the index body into `render<X>Index(context)`
  and have `index` plus every `*Resolve` call it; the three `show` twins share
  `editPanelRedirect(indexHref, rawId)` (`app/utils/grid-state.ts`).
- **Assert the pages are identical.** `normalizeGridHtml()` (`test/utils.ts`)
  strips per-render noise, then the test compares the bodies byte for byte:
  `<script>` blocks (import map, entry, `rmx-data` client-entry ids),
  `<!-- rmx:h:… -->` hydration markers, `nonce="…"`, the CSRF token in
  `<meta name="csrf-token">` and `_csrf` inputs, and `name="returnTo"` (derived
  from the request URL, so it legitimately differs). Used by
  `admin-chatlog.test.ts` / `admin-messages.test.ts`.

## When to use

- An invariant is enforced by comments, `AGENTS.md`, or reviewer memory; a new
  route/import/nav entry can violate it without a type error.
- A workaround keeps being re-applied per site (`*Resolve`, `data-rmx-target`
  twins, per-page registries).
- A derived registry replaces parallel lists (labels, nav, frame targets).

## When not to use

- Style/preference rules — encode those as lint rules instead.
- Rules already enforced by the type system, `router.map()` startup throws, or
  asset `allowFiles` (a test would duplicate the failure, not surface it).
- A one-off migration check — a script is enough.
