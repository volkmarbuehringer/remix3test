# Architecture Review — newapp

**Date:** 2026-12-14
**Scope:** `app/`, `db/`, deploy entrypoints, CI, architecture docs.
**Method:** read-only static review plus tree measurements. No code changes, no load tests.
**Basis:** the 2026-11-29 [architecture review](./architecture-review-2026-11-29.md), ADR-004,
ADR-006, ADR-007, and the code as it stands after the WP1 grid extraction and the WP3
ingestion hardening.
**Assumed mode:** a Remix 3 showcase/reference application (ADR-007) that is deployed like a
product. That framing changes the priority of findings: correctness and boundary discipline
still come first, but "a newcomer can tell a demonstration from a product path" is now a
first-class quality attribute.

---

## 1. Verdict

The architecture remains in very good shape. The invariant-enforcement habit is the defining
strength of the codebase, and the P0 risks from the November review are closed or materially
reduced: the upload sweep now refuses to delete on a missing/empty storage root
(`app/data/upload-files-sweep.ts:90-156`), the pre-auth body cap is explicit at 64 MiB
(`app/middleware/uploads.ts:34`, `:229`), `/admin` + `/verwaltung` have a structural
authorization choke point (`app/middleware/admin-area.ts`), and server + browser suites now
run on every PR (`.github/workflows/test.yml`).

No new P0 was found. The remaining risks are **design coherence and second copies of policy**,
not a need to re-architect:

1. **Credential state has no single write policy.** Password changes are written in three
   business paths with subtly different side effects; only one clears outstanding reset
   tokens. This is the one finding with a direct security consequence.
2. **Showcase surfaces are not yet marked as such.** The app now ships paired
   implementations (database clients vs. service clients, BYTEA uploads vs. filesystem
   uploads, three AI surfaces) that read as parallel product features in the navigation.
3. **New seams lack an explicit contract.** The service-backed clients lab is an HTTP
   integration living inside `app/data` with no authentication, contract or upstream
   observability; the AI surfaces share helper pieces but not a run-lifecycle contract.

| Area                  | Assessment      | Decided by                                                                                                       |
| --------------------- | --------------- | ---------------------------------------------------------------------------------------------------------------- |
| Enforced architecture | Strong          | Layering, route-contract, admin-boundary, grid, asset-boundary, schema-alignment and migration fitness tests     |
| Security baseline     | Strong          | Nonce CSP, CSRF, hashed tokens, upload checks, hardened webhooks, 600k PBKDF2, atomic login limiter              |
| Data integrity        | Good            | Real constraints and locks, transactional audit; one credential-policy gap, two upload policies                  |
| UI composition        | Mixed           | Shared grid primitives and full mobile-card coverage landed; largest page/client modules are still 1.6k–2.4k LOC |
| Operability           | Fair            | Request ids, JSON logs, Prometheus metrics, `/health`; no tracing, alerting or backup/restore runbook            |
| Scalability           | Deliberate cap  | ADR-004: one process, process-local sessions/SSE/rate limits/uploads; scale up, externalize before scaling out   |
| Showcase coherence    | Needs work      | ADR-007 accepted, labels not applied; derived from the two client labs and two upload stacks                     |
| Test architecture     | Strong, one gap | Server + browser on PR; e2e still manual-only                                                                    |

---

## 2. Operating model and current shape

```
Browser — SSR frames, SSE, ~65 client-entry modules
   │
   ▼
27-stage middleware chain (app/middleware/root.ts)
  request id → logging/metrics → security headers → CSP → compression → static
  → rate limit → timeout (opt-in) → query abort → frame redirects → session
  → viewport → async context → DB → auth → mailer → upload scopes → body parsers
  → method override → JSON body → CSRF → asset entry → render → admin boundary → JSON
   │
   ▼
routes.ts (178 route declarations) → controllers (request orchestration)
   ├─ app/data (aggregate reads/writes; 11 typed tables + raw-SQL operational tables)
   │     └─ PostgreSQL pool (max 20)
   ├─ app/ui (pages, layouts, grid/theme primitives) + app/assets (browser runtime)
   ├─ app/actions/mastra (agents and workflows) ──► Mastra store pool (5 + 3 observability)
   │     └─ app-owned run pointers: chat_runs, chat_pending_gates,
   │        support_agent_pending_gates, admin_active_runs, mastra_workflow_snapshot
   └─ clients-service adapter ──► external Go service
```

**Scale:** 498 production TS/TSX modules / ~96k LOC; 367 test files / ~90k LOC;
12 journalled migrations; 21 tables in the baseline; ~65 client entries;
41 exemptions in the route-contract table.

**Request model:** HTML over the wire. Some routes have a same-path GET twin because the
frame runtime commits a form's action path as the frame's `src`; the route-contract test
pins that convention with a transport-annotated exemption table. This is accepted vendor
coupling, not accidental duplication.

---

## 3. Delta since 2026-11-29

| Prior item                                       | Status        | Evidence                                                                                                                             |
| ------------------------------------------------ | ------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| P0-1 sweep deletes upload metadata on missing fs | Closed        | root-missing / empty-storage / mass-delete guards in `app/data/upload-files-sweep.ts`                                                |
| P0-2 pre-auth ~1 GiB body buffering              | Closed        | `MAX_FORM_BODY_BYTES = 64 MiB`; auth and upload scopes run before the parsers                                                        |
| P0-3 admin auth by convention                    | Closed        | `admin-area.ts` middleware + prefix tests; `/admin/uploads` is the one documented customer exception                                 |
| P0-4 tests not gating PR                         | Mostly closed | server + browser suites run in `test.yml` on push/PR; e2e remains manual in `ci.yml`                                                 |
| P1-1 production demo seeding                     | Closed        | `SEED_DEMO_DATA` gate + advisory-locked seed transaction                                                                             |
| P1-2 best-effort audit after commit              | Mostly closed | 34 strict in-transaction calls; 5 best-effort sites remain, each with a reason                                                       |
| P1-3 two upload stores                           | Open          | both stores, both nav entries, separate quota/retention policies                                                                     |
| P1-4 single-node assumption                      | Decided       | ADR-004 with exit triggers and ordered exit plan                                                                                     |
| P1-5 observability                               | Partial       | request ids, JSON `http.request` lines, Prometheus registry; no app tracing, error tracking or alerts                                |
| P1-6 admin grid duplication                      | Closed        | `app/ui/grid/*` primitives, grid-contract test, mobile-card coverage extended to every stacked grid                                  |
| P2-4 webhooks                                    | Partial       | HMAC signature + delivery-id idempotency exist, but signing is opt-in via `WEBHOOK_SIGNING_SECRET`; unset keeps the bearer-only path |
| P2-5 login hardening                             | Closed        | 600k PBKDF2, dummy-hash timing path, atomic reserve/refund limiter                                                                   |
| P2-7 demo surfaces                               | Decided       | ADR-007 (showcase); labeling is an open WP5 follow-up                                                                                |
| P2-9 skip link / `<main>` anchor                 | Open          | `app/ui/layout.tsx:34` still has a bare `<main>` and no skip link                                                                    |

---

## 4. What is still strong

- **Architecture is executable.** `layering.test.ts`, `route-contract.test.ts`,
  `admin-area.test.ts`, `grid-contract.test.ts`, `asset-boundary.test.ts`,
  `schema-alignment.test.ts` and `db-migrations.test.ts` turn conventions into failures.
  This is the right response to a fast-moving vendor pin.
- **The write-policy idea is right.** `setUserDisabled()` and
  `deleteAppointmentsForUser()` show how far a data-layer policy can go without a generic
  service layer; transactional audit protects privileged writes at the cost of failing
  closed.
- **Security is deliberate, not incidental.** Nonce-only CSP, no `unsafe-inline`, CSRF on
  every mutating surface, token hashing, single-use callback, magic-byte upload checks,
  opt-in signed/idempotent webhook ingestion, and a structural admin boundary with
  explicit exceptions.
- **Durability around AI is thought through.** Mastra owns run state; the app keeps durable
  ownership and pending-gate pointers, and the shared gate store plus per-surface stores
  are documented rather than accidental.
- **Tests hit real systems.** Real ephemeral Postgres, real browser boundary tests, one
  shared read/write schema (`list-input.ts`) for the editor and REST API.
- **The extraction campaigns worked.** WP1 removed hand-rolled sort headers and sampled
  mobile-card layouts; WP3 replaced best-effort ingestion with signed, idempotent webhooks.

---

## 5. Findings

### 5.1 [P1] Credential-state writes are not one policy, and reset tokens escape it

ADR-006's principle is that an aggregate owns its writes. `setUserDisabled()` follows it.
Password state does not. The same credential transition is open-coded at:

- `app/actions/admin/users/controller.tsx:586-604` (admin password edit: `token_version`
  bump, API-token wipe, audit),
- `app/actions/settings/controller.tsx:309-316` (self-service change: same bump + wipe,
  session tv rewritten, security events),
- `app/actions/auth/controller.tsx:524-533` (password reset: same bump + wipe, **and** it
  clears `password_reset_token` / `password_reset_expires`),
- `app/actions/admin/users/controller.tsx:441-443` (admin create: initializes `token_version`
  to 1), with the user delete path at `:701` also wiping API tokens.

The behavior already diverges: the two password-change paths that do not go through a reset
link leave an outstanding reset token intact, so a previously issued reset link remains
valid after the user (or an admin) changes the password. This is precisely the drift class
ADR-006 was written to eliminate, and the reset link lifecycle is security-relevant.

**Recommendation.** Add one data-layer policy, e.g.
`setUserPassword(tx, { id, passwordHash, now })`, that owns the password hash,
`token_version` bump, API-token wipe, reset-token clearing and `updated_at`. Keep the
caller-owned transaction and keep the caller's audit/security-event decisions. Replace all
three business write sites, and add one test per site asserting the full state transition
(old sessions, bearer tokens and reset links all dead). A small source-level guard can
forbid new direct `password_hash` writers outside the helper. This is the cheapest place
to finish ADR-006's promise before extending it to other aggregates.

### 5.2 [P1] Showcase surfaces are still indistinguishable from product surfaces

ADR-007 accepts that demo surfaces are intentional, but the labels it mandates are not in
place. In `app/ui/navigation.ts:29-37`, the "Daten" group lists, as peers:

- `Client-Test` (database-backed client CRUD) and `Client-Test (Service)` (HTTP-service
  client CRUD),
- `Uploads` (BYTEA, customer-accessible) and `Upload (Dateisystem)` (filesystem streaming),
- alongside actual product items (`Benutzer`, `Listen`, `Nachrichten`, …).

The `/admin/uploads` exception is also the only customer-accessible path under `/admin`
(`app/middleware/admin-area.ts:26`). The duplication is defensible as a showcase of two
implementations, but a visitor cannot infer that from the application. A showcase whose
demonstration surfaces look like competing product features teaches the wrong model.

**Recommendation.** Add a `kind: 'product' | 'showcase'` field to the nav metadata (the
single source of truth in `navigation.ts`), render a visible "Demo"/"Showcase" badge and
group showcase items separately. Apply the same badge to demos without nav entries
(`/scroll-restoration`; `/ui` is dev-only). Record a surface table (route, purpose
demonstrated, backing store, owner) in one place and make it the checklist for WP5. A new
rule for the repo: a showcase surface may duplicate a product surface only if it says so
and either shares the cross-cutting policy or documents why it does not. This is a small
change with a large effect on how the app reads.

### 5.3 [P1] The service-backed clients lab lacks an explicit integration boundary

`app/data/clients-service.ts` is a typed HTTP adapter for a Go "clients" service. It lives
in the data layer, uses `CLIENT_SERVICE_URL` (default `http://localhost:8080`,
`clients-service.ts:11,69`), sets a fixed 5 s timeout (`:136`), and does no authentication,
request-id propagation, retry/backoff or upstream metrics. The controller maps every
upstream failure to a 502 page and tests run against a stubbed HTTP server
(`app/actions/client/service-controller.test.ts`). The route is mounted as an ordinary
admin page and its tests prove application behavior, not agreement with the real service.

That is acceptable for a deliberately local demonstration, but not yet a safe reference for
"how to integrate a service". Service-client routes are the kind of pattern that tends to be
copied into production. The route also duplicates the clients domain: writes through it are
not covered by the app's audit log or transaction policy, so the same customer record has
two different reliability and audit stories.

**Recommendation.** Decide and record the intent:

- **If it is a demonstration:** label it as such (see 5.2), require the env var instead of
  silently defaulting to localhost, and state in the page/README that it talks to an
  external service.
- **If it is a real integration:** give it a named boundary (`app/integrations/` or an
  explicit "data includes remote adapters" note), a small ADR, authentication/mTLS or a
  documented trusted-network assumption, a versioned/pinned contract (OpenAPI/JSON Schema
  snapshots shared with the service, or contract tests run against the service in CI),
  bounded retry for idempotent reads, a circuit-breaker/degraded mode for list views, and
  the same request-id/log-metric treatment as the rest of the app.

Either way, add request-id propagation and a metric for upstream duration/errors; otherwise
the first symptom of an upstream change is a 502 page with no trace.

### 5.4 [P1] Two upload stacks still carry two policies

The dual upload architecture survives the last review:

| Policy               | `uploads` (BYTEA)                                         | `upload_files` (filesystem)                                                |
| -------------------- | --------------------------------------------------------- | -------------------------------------------------------------------------- |
| Storage              | database bytes                                            | files on disk + index row                                                  |
| Customer access      | `/admin/uploads` (owner-scoped, explicit exception)       | `/admin/uploadnew` (admin-only)                                            |
| Quotas               | 500 MB global / 100 MB per user                           | 500 MB global / 100 MB per user (separate env vars)                        |
| Retention            | 90-day sweep (`maintenance.ts:22,107-109`)                | no retention; filesystem orphan sweep                                      |
| Delete-user behavior | `uploaded_by = NULL`; rows hit the 90-day retention sweep | `uploaded_by = NULL`; no retention, so files and rows persist unattributed |
| Controllers / pages  | `admin/uploads` (1,393 lines)                             | `admin/uploadnew` (531 lines)                                              |

Two copies of quota, retention, ownership and authorization semantics are exactly what
ADR-006-style reasoning should prevent. The storage split can be a showcase in itself
("streaming to disk vs. database bytes"), but the _policy_ should not be split.

**Recommendation.** Extract one upload policy (owner, per-user/global quota, retention
window, delete-on-user-delete semantics) and implement it once per operation, with the
storage backend as the only adapter. Apply a retention window to filesystem uploads or
state explicitly why it differs. Decide whether the BYTEA store remains a product path
(then retire the duplicate) or a showcase backend (then label it, as in 5.2). The
`UPLOAD_FILES_DIR` persistence issue is accepted separately via ADR-004, but the policy
duplication is independent of it.

### 5.5 [P2] AI run ownership spans three surfaces and five pointer tables

`/chat`, `/admin/support-agent`, and `/admin/agent-events` each have their own
`createNativeTurnGuard`, stream/reconnect handling and durable pointer table
(`chat_runs`, `chat_pending_gates`, `support_agent_pending_gates`, `admin_active_runs`,
`mastra_workflow_snapshot`). The pieces that should be common are partly shared:
`app/utils/agent-chat.ts`, `agent-sse.ts`, and `agent-gate-store.ts`. The remaining
per-surface parts re-implement lifecycle details (start/supersede, suspend, clear guarded
by run id, reconnect, terminal cleanup) and each controller carries test-only injection
seams for the runtime.

Mastra is the source of truth for run state and the app pointers are explicitly durable
projections; that is a sound split. The design risk is that the _lifecycle contract_ is
copied, so a fix to one surface (e.g. a race between a stale terminal hook and a newer
run) must be found and applied in three places. The transaction boundary also stops at
Mastra's stores: privileged mutations via workflows use the app's strict audit, while the
Mastra thread store does not, which ADR-006 already notes.

**Recommendation.** Define one small agent-runtime module (not a framework) that owns the
lifecycle state machine and the per-actor pointer-table operations, with adapters for the
support and customer agents plus the workflow surface. Add one restart/reconnect matrix
test across the three surfaces. Record the ownership and audit boundary in an ADR rather
than only in comments. This can follow the current feature freeze on new AI surfaces; it
does not block anything.

### 5.6 [P2] Large modules are the remaining maintainability cost

The grid extraction removed the worst duplication. The largest modules are now cohesive
_feature_ files, not stamped-out copies, but they are large enough to make review and
change risky:

- `app/actions/lists/public/lists-view.tsx` (2,364) and `lists-client.tsx` (2,176);
  `app/ui/admin-lists-page.tsx` (1,595); `app/ui/lists-layout.tsx` (1,232).
- UI pages: `admin-users-page.tsx` (1,373), `admin-offering-configs-page.tsx` (1,356),
  `admin-messages-page.tsx` (942), `admin-resources-page.tsx` (863),
  `admin-offerings-page.tsx` (817).
- Controllers: `admin/uploads` (1,393), `settings` (1,004), `lists` (817),
  `admin/users` (808), `verwaltung/appointments` (740).

The lists area alone is ~8k LOC across five modules and behaves like a small application
(autosave, drag/drop, bulk operations, import/export, PDF). That can be the point of the
showcase, but it should be a deliberately bounded context.

**Recommendation.** Split by use case, not by layer: one module per command/query group
(e.g. list item commands, list membership, list export) with the controller reduced to
parse → authorize → call → format. Keep views split by panel/region. Apply it
incrementally behind existing tests, starting with the controller paths that duplicate
policy (credential writes, list item writes) rather than doing a global "service layer"
rewrite. The ADR-006 rejection of a generic service layer still holds.

### 5.7 [P2] E2E remains manual and its inventory is stale

Server and browser suites gate PRs, which covers most regressions. The 64 e2e files / 344
tests (about 521 s, Chromium + Firefox per the recorded full run) are manual-only
(`.github/workflows/ci.yml` is `workflow_dispatch`). Yet the frame runtime, view
transitions, prefetch and pointer interactions are only fully proven in e2e, and the app
has ~65 client entries. A regression in those boundaries can merge green.

`docs/e2e-boundary-inventory.md:14` also still records the 2026-11-12 shape (44 files /
224 tests) while the suite is now 64 / 344, so the document no longer describes the suite
it governs.

**Recommendation.** Add a scheduled e2e job (Chromium + Firefox, nightly or on a release
branch) and run the suite on the vendor pin bump; keep the full manual run for broad
release checks. Update the boundary inventory counts and add the newer files (lists UX,
prefetch, frames) to its table. Do not re-enable WebKit nightly until the runner-start
problem described in AGENTS.md is resolved.

### 5.8 [P2] Decision-record and documentation drift

The ADR directory currently holds only ADR-006 and ADR-007; the accepted ADR-004 lives at
`docs/adr-004-single-node-deployment.md`, and there is no ADR index. The November review
proposed decisions for the admin boundary and the frame action-path/GET-twin contract;
both are now implemented and test-enforced but have no ADR. The workflow-vs-function rule
(ADR-003) was proposed but is still not decided, while the lock/unlock/cancel workflows
still exist alongside the composite workflows.

README also contains stale claims: line 10 names the `ai` + `@ai-sdk/openai-compatible`
SDK (no longer direct dependencies), and line 32 says migration and seeding run
automatically "on first startup" without noting that demo data is gated by
`SEED_DEMO_DATA` in production.

Small accessibility debt: no skip link and `<main>` lacks an id/tabindex
(`app/ui/layout.tsx:34`), so keyboard users cannot jump past the navigation; this was
P2-9 in the previous review.

**Recommendation.** Move ADR-004 under `docs/adr/`, add an ADR index, record retro-ADRs
for the two implemented invariants, and either accept or drop the workflow-rule proposal
so it is not carried indefinitely. Refresh the README claims and the e2e inventory, and
add the skip link/landmark ids while touching the shell.

---

## 6. Accepted trade-offs and their triggers

These are deliberate and should not be "fixed" without reversing the decision:

| Decision                                                         | Why it is fine now                                                                        | Trigger to revisit                                                                       |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Single process, local sessions/SSE/rate limits/uploads (ADR-004) | One node, explicit exit plan, multi-instance warning at boot; no HA requirement yet       | HA requirement, rolling deploy, >~200 SSE streams, CPU/memory saturation, second replica |
| TLS terminated in the app                                        | Avoids a trusted-proxy/false-IP migration; keep the socket-derived `X-Client-Ip` contract | Adding a proxy (then set trusted-proxy IP handling first)                                |
| Frame action-path = frame `src`, GET twins/exemptions            | Vendor transport constraint, documented and test-enforced                                 | Vendor exposes a canonical frame URL; otherwise keep the table explicit                  |
| Migrations + seed at boot                                        | Migrations are advisory-locked; demo seed is gated and serialized                         | Before replicas or a real multi-tenant deployment, move migration to a deploy job        |
| Remix preview pin (30-day retention)                             | Daily expiry check, lockfile, documented bump ritual                                      | Pin approaches pruning; mirror the two tarballs and record a fallback                    |
| No backup/restore runbook, no alerting/tracing                   | Acceptable for a showcase; not an acceptable production posture                           | Any production data-loss or availability requirement; document the drill before then     |

The last row is the one place where "showcase" and "deployed app" should be reconciled
explicitly. The DB review already flagged backups as P1; that report is still the source
for the operational decision.

---

## 7. Target shape and roadmap

The current shape is right; the target is the same shape with three explicit seams and a
smaller set of policies:

- **Surface metadata** (product vs. showcase) in the nav registry, with labels on demo
  routes.
- **A write-policy/data module for user credentials** (extend ADR-006) and one upload
  policy shared by both storage backends.
- **A named integration boundary** for the Go clients service (or an explicit demo
  designation), and one agent-runtime lifecycle module over Mastra.

**Now (1–2 weeks, small changes):**

1. Credential policy helper + reset-token invalidation tests (5.1) — highest value.
2. ADR-007 labeling/badge + showcase grouping in the nav (5.2); add the surface table.
3. Add the two retro-ADRs (admin boundary, frame action-path) and move ADR-004 into
   `docs/adr/` with an index (5.8).
4. Add the skip link and `<main>` landmark id.
5. Decide whether the service clients route is a demo or an integration; write the ADR
   either way (5.3).

**Next (1–2 months):**

6. Extract the shared upload policy and align retention/delete semantics (5.4).
7. Define the agent lifecycle module and the restart/reconnect matrix test (5.5).
8. Add a nightly e2e workflow; refresh `docs/e2e-boundary-inventory.md` and README (5.7).
9. Split the two or three largest controllers/views by use case, one slice at a time
   with existing tests (5.6).

**Later (on trigger, not before):**

10. Execute the ADR-004 exit plan in order: sessions → SSE fan-out → uploads → rate limits
    → TLS proxy → deploy-time migrations → replicas.
11. Mirror the pinned Remix artifacts internally and record the fallback fork process.

---

## 8. Open questions

1. **What is the clients-service route intended to be** — a permanent integration with a
   service owner and contract, or a local demonstration? The answer sets the amount of
   auth/retry/observability work (5.3).
2. **Is the dual upload architecture a teaching feature or product flexibility?** If it is
   a teaching feature, label it; if not, pick one storage path (5.4).
3. **Are the three AI surfaces three deliberate demos, or one product capability with
   three entry points?** This decides whether they need a shared lifecycle contract now
   (5.5).
4. **What availability/durability bar does the deployed showcase have?** If "none beyond a
   working demo", say so in an ADR; if any, the backup/alerting and ADR-004 triggers need
   dates.

---

## Appendix — measurements

| Metric                                          | Value                                           |
| ----------------------------------------------- | ----------------------------------------------- |
| Production TS/TSX                               | 498 files / 96,176 LOC                          |
| Test TS/TSX (under `app/` + `test/`)            | 367 files / 90,199 LOC                          |
| Route declarations in `routes.ts`               | 178 get/post/put/patch/del/form/resources calls |
| Middleware stages in `app/middleware/root.ts`   | 27                                              |
| Tables in the baseline / journalled migrations  | 21 / 12                                         |
| Typed `table()` definitions                     | 11 (10 exported + notifications)                |
| Client-entry declarations (production files)    | 65                                              |
| Route-contract exemptions                       | 41                                              |
| Strict audit call sites / remaining best-effort | 34 / 5                                          |
| Recorded full suite (AGENTS.md, 2026-12-14 pin) | server 2,550 · browser 1,326 · e2e 344 tests    |
| PostgreSQL pools                                | app 20 · Mastra 5 · Mastra observability 3      |
