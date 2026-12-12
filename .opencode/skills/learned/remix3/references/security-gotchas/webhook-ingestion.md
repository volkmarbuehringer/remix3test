# Webhook Ingestion: Signed Deliveries and Idempotency

**Source:** WP3, 2026-12-12 architecture re-review (commits `90177ac`, `2ef0e02`)
**Applies to:** `app/actions/webhook/controller.tsx`, `app/actions/app-webhook/controller.tsx`, `app/middleware/json-body.ts`

## Problem

Bearer-token auth alone means a leaked token can replay captured requests
forever, and a sender retry stores a duplicate row, re-broadcasts the SSE
invalidate, and re-forwards `/app-webhook` payloads to Hermes. The fix must be
rollout-safe (existing senders keep working) and must verify the exact received
bytes, not a re-serialization.

## Pattern

1. **Opt-in, fail-closed gate.** `WEBHOOK_SIGNING_SECRET` unset → legacy
   bearer-only path (no behavior change, so enabling cannot break a sender that
   has not adopted signing yet). Set → every request must be signed.
2. **Signature contract.** `X-Webhook-Timestamp` (ms, `String(Date.now())`),
   `X-Webhook-Signature: sha256=<hex>`, `X-Webhook-Delivery-Id`. HMAC-SHA256
   over `` `${timestamp}.${rawBody}` ``; compare with `timingSafeEqual` after a
   length check. Reject timestamps outside ±5 min.
3. **Raw body capture.** `request.json()` consumes the stream, so the root
   `jsonBody()` middleware must keep the text: read `request.text()` then
   `JSON.parse`, and expose it via a `RawBody` context key/property
   (`app/middleware/json-body.ts`). Never re-serialize parsed JSON for the
   signature — key order/whitespace differ.
4. **Delivery-id idempotency.** Migration:
   `delivery_id TEXT` + `CREATE UNIQUE INDEX ... (delivery_id) WHERE delivery_id IS NOT NULL`.
   Insert writer:
   `INSERT ... ON CONFLICT (delivery_id) WHERE delivery_id IS NOT NULL DO NOTHING RETURNING id`;
   when no row returns, `SELECT id ... WHERE delivery_id = $1` → `{ id, duplicate }`.
   `insertAppWebhookRequest` delegates to the single writer (ADR-006).
   Replays skip the SSE broadcast and Hermes forward; `/app-webhook` returns the
   stored original payload.
5. **Failure handling.** Generic `401 {"error":"Unauthorized"}` (no probing
   oracle); log a `webhook_signature_failed` security event with
   `{ reason, path, deliveryId }`; `webhookSignature()` runs before
   `apiTokenAuth()`.

## Gotchas

- **Tests must sign independently** (`createHmac` in the test helper) so a bug
  in the app signer cannot sign and verify itself. See
  `app/utils/webhook-signature.test.ts` and `signedWebhookHeaders` in
  `test/utils.ts`.
- **An intentional unique violation aborts a Postgres transaction** — put the
  conflicting insert last or wrap it in a savepoint; a following statement in
  the same `db.transaction` fails with "current transaction is aborted".
- **`exactOptionalPropertyTypes`**: a delegated `deliveryId?: string` rejects
  an explicit `undefined`; type it `deliveryId?: string | undefined`.
- **Lint requires canonical header names** in `Headers.get(...)`
  (`X-Webhook-Timestamp`, not lowercase).
- **Retention frees delivery ids**: the idempotency window equals
  `WEBHOOK_REQUESTS_RETENTION_MS`; a replay after the sweep inserts a new row.
- **Storing the signature header is safe** (HMAC-derived, one-way);
  `SENSITIVE_HEADERS` strips credentials only. Decide deliberately before
  adding new credential-bearing headers to the stored set.
- **The gate is opt-in**: production hardening requires setting the secret
  (documented in `.env.example`); verify it is set wherever signed ingest is
  claimed.

## Verification

- `app/utils/webhook-signature.test.ts` (constant-time compare, window,
  delivery-id limits) — 14/14.
- `app/actions/{webhook,app-webhook}/controller.test.ts` — unsigned 401, signed
  200 + stored id, tampered/stale/missing-header 401, replay → same id +
  `duplicate:true` + no second row/Hermes call, security event logged.
- `app/db-migrations.test.ts` — delivery-id uniqueness (NULL duplicates
  allowed) and EXPLAIN-proven sort indexes.
- Full suite at the time: server 2537 / browser 1326 / e2e 328, all green.
