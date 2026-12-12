# TDD Evidence — WP3: Ingestion Hardening, Login Timing Parity, Sort Indexes

**Date:** 2026-12-12 · **Branch:** `main`
**Source:** 2026-12-12 architecture re-review (follow-up to
`docs/architecture-review-2026-11-29.md`), work package **WP3**. Journeys were
derived from the review's verified-open findings; no `*.plan.md` was supplied.

## User journeys

1. As an external sender, I want my webhook delivery to be authenticated by a
   signature (not just a bearer token), so a leaked token cannot replay captured
   requests forever.
2. As an external sender, I want a retried delivery to be idempotent, so a retry
   does not store a duplicate row, re-broadcast an SSE invalidate, or re-forward
   to Hermes.
3. As a privacy-conscious operator, I want the browser login to take the same
   time for an unknown email as for a wrong password, so response time is not an
   account-enumeration oracle.
4. As an admin, I want grid sorts to use an index, so a whitelisted sort does not
   seq-scan into a `statement_timeout` 500 as the table grows.

## Task report (RED → GREEN)

| Task | Validation command | RED | GREEN |
|---|---|---|---|
| Webhook signature util | `remix test --type server app/utils/webhook-signature.test.ts` | compile fail (module missing) | 14/14 pass |
| Insert delivery-id idempotency | `remix test --type server app/data/webhook-requests.test.ts app/data/app-webhook.test.ts` | 6 fail (`{id,duplicate}` shape absent) | pass |
| `/webhook` + `/app-webhook` HMAC gate | `remix test --type server app/actions/webhook/controller.test.ts app/actions/app-webhook/controller.test.ts` | unsigned→200, replay re-forwarded | pass |
| Browser login timing parity | `remix test --type server app/actions/auth/auth-login.test.ts` | unknown email took **5.8 ms** (< 25 ms floor) | **80.4 ms** (real PBKDF2) |
| delivery_id uniqueness + sort indexes | `remix test --type server app/db-migrations.test.ts` | column/index absent | pass (EXPLAIN uses each index) |

RED checkpoint: `90177ac` (6 fail in data/util targets, 12 fail in
controller/auth/migration targets; every failure caused by the missing
implementation, not test setup). One test-side correction during GREEN: the
delivery-id uniqueness test originally ran a statement after an intentional
unique violation, which aborts a Postgres transaction; reordered so the
conflicting insert is last (test bug, not implementation).

## Test specification (what is guaranteed)

| # | Guarantee | Test | Type | Result |
|---|---|---|---|---|
| 1 | A correctly signed, fresh request is accepted; tampered body / wrong secret / stale or future timestamp / missing header / bad format / over-long delivery id are rejected | `app/utils/webhook-signature.test.ts` | unit | PASS |
| 2 | Signature comparison is constant-time and the header round-trips | `webhook-signature.test.ts` (`webhookSignatureHeader…`) | unit | PASS |
| 3 | Unsigned request with a valid bearer token is rejected when the secret is set | both `controller.test.ts` signing suites | integration | PASS |
| 4 | A signed delivery stores its `delivery_id` | `webhook/controller.test.ts` | integration | PASS |
| 5 | A replayed delivery id resolves to the original row, inserts no second row, returns `duplicate:true`, and does not re-broadcast | `webhook/controller.test.ts` | integration | PASS |
| 6 | A replayed app-webhook delivery is not re-forwarded to Hermes and returns the stored original payload | `app-webhook/controller.test.ts` | integration | PASS |
| 7 | A rejected signature logs a `webhook_signature_failed` security event | `webhook/controller.test.ts` | integration | PASS |
| 8 | Insert resolves a repeated delivery id to the original row; NULL delivery ids never collide | `webhook-requests.test.ts`, `app-webhook.test.ts` | unit | PASS |
| 9 | The partial unique index rejects a duplicate delivery id but allows NULL duplicates | `db-migrations.test.ts` | integration | PASS |
| 10 | Every whitelisted-sort index exists and the planner uses it (EXPLAIN, seq scans off) | `db-migrations.test.ts` | integration | PASS |
| 11 | Browser login for an unknown email spends ≥ 25 ms (a real password check) | `auth-login.test.ts` | integration | PASS |

## Full-suite verification (GREEN)

- `npm run test:server` → **2537 pass / 0 fail**, 1 skipped, 1 todo (227 files / 395 suites / 2539 tests, ~224 s).
- `npm run test:browser` → **1326 pass / 0 fail** (84 files / 136 suites, ~97 s).
- `npm run test:e2e` → **328 pass / 0 fail** (64 files / 68 suites, Chromium + Firefox, ~960 s).
- `npm run typecheck` → clean (tsc + bun tsconfig).
- `npm run lint` → clean (oxlint `--max-warnings=0` + theme conformance OK).
- `npm run format` → all 952 files correct.
- `npm run knip` → clean (after making `MAX_DELIVERY_ID_LENGTH` module-private).

## Coverage and known gaps

- The HMAC gate is **opt-in**: with `WEBHOOK_SIGNING_SECRET` unset the endpoints
  keep bearer-only behavior (covered by the pre-existing unsigned tests). This is
  a deliberate rollout choice so enabling it cannot break a sender that has not
  adopted signing. Production hardening requires setting the secret.
- Sort-index EXPLAIN proof runs with `enable_seqscan = off` on the seeded test
  volume; it proves the index is *usable* for the grid ORDER BY, not production
  row-count behavior. Re-check with `EXPLAIN ANALYZE` at production volume.
- WP3 does **not** touch the global upload-quota race or upload-store duality
  (WP2), grid consolidation (WP1), alerting/backup (WP4), or the agent
  write-surface audit (WP5). Demo-surface *labeling* is a WP5 follow-up; the
  decision is recorded in `docs/adr/adr-007-demo-surfaces-are-showcase.md`.

## Merge evidence (checkpoint commits on `main`)

- RED: `90177ac` — test: add RED reproducers for WP3 ingestion hardening and sort indexes
- GREEN: `2ef0e02` — fix: harden webhook ingestion, close login timing oracle, add sort indexes
- REFACTOR: `53577fb` — refactor: make MAX_DELIVERY_ID_LENGTH module-private (knip)

If squashed, preserve this RED/GREEN/refactor summary and the full-suite numbers
above in the squash body or PR description.
