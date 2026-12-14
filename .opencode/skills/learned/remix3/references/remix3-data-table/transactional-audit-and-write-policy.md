# Transactional Audit and One Write Policy per Aggregate

**Extracted:** 2026-11-30
**Context:** Tightening a privileged mutation from post-commit `logAdminAction` to
`logAdminActionStrict(tx, …)`, centralizing a state transition in `app/data`, or fixing
tests that mocked `db.exec` and stopped intercepting after the write moved into
`db.transaction`.

## Problem

Best-effort audit is written after the mutation commits, so a crash loses the record of a
committed privileged change. Moving the audit into the mutation transaction is correct but
introduces four traps:

1. The audit row can violate a foreign key if it is inserted after deleting the user it
   references (self-delete).
2. A data helper that always bumps `token_version` plus a caller that also bumps it for a
   password change double-bumps credentials.
3. Tests that simulate a write failure by mocking `db.exec` miss the write once it runs on
   the transaction handle (`tx.exec`).
4. Not every write can join `context.db`'s transaction; forcing it where the store uses a
   separate pool produces a false atomicity claim.

The same migration also exposes a second-copy problem: the same state transition exists on
several surfaces with slightly different timestamp/token/audit behavior.

## Solution

### 1. Put the policy in `app/data`, keep the transaction in the caller

The helper takes a `Database` (so it accepts both the root handle and a tx) and never opens
its own transaction. The caller decides the transaction boundary and writes the audit row
inside it.

```ts
// app/data/admin-users.ts
export async function setUserDisabled(
  db: Database,
  options: { id: number; disabled: boolean; now?: number },
): Promise<boolean> {
  let now = options.now ?? Date.now()
  let result = options.disabled
    ? await db.exec(
        `UPDATE users
         SET disabled_at = $1, updated_at = $1, token_version = token_version + 1
         WHERE id = $2 AND disabled_at IS NULL`,
        [now, options.id],
      )
    : await db.exec(
        `UPDATE users
         SET disabled_at = NULL, updated_at = $1, token_version = token_version + 1
         WHERE id = $2 AND disabled_at IS NOT NULL`,
        [now, options.id],
      )
  return (result.affectedRows ?? 0) > 0
}
```

```ts
await db.transaction(async (tx) => {
  let changed = await setUserDisabled(tx, { id, disabled: targetDisabled, now })
  if (!changed) return
  await logAdminActionStrict(tx, {
    admin_user_id: authIdentity.id,
    admin_email: authIdentity.email,
    action_type: 'update',
    target_type: 'users',
    target_id: id,
    details: { disabled_at: targetDisabled ? 'set' : 'cleared' },
  })
})
```

Both directions bump `token_version`: locking invalidates live credentials, and unlocking
must not let a session issued before the lock come back to life. The conditional `WHERE`
makes a retry a no-op: no second bump, no `updated_at` movement, and no audit row.

### 2. Order the audit row against foreign keys

`audit_logs.admin_user_id` references `users(id)` with `ON DELETE SET NULL`. On a
self-delete, insert the audit row **before** deleting the user inside the same transaction:

```ts
await db.transaction(async (tx) => {
  await logAdminActionStrict(tx, { admin_user_id: user.id, ... })
  let deleted = await deleteUser(tx, user.id)
  if (!deleted) throw new Error('Account deletion removed no rows')
})
```

Inserting after the delete fails the FK and rolls the whole deletion back.

### 3. Passwords are their own write policy

`setUserPassword(tx, { id, passwordHash, now? })` in `app/data/user-credentials.ts` owns the whole password transition: writes the hash, bumps `token_version`, clears `password_reset_token`/`password_reset_expires`, deletes the user's `api_tokens`, and touches `updated_at`. Callers compute the hash outside the transaction and keep their audit/security-event decisions.

The admin combined password + disabled edit composes the policies: `setUserPassword` owns the single bump, then `setUserDisabled(tx, { ..., bumpTokenVersion: false })` applies the state transition. Never write `password_hash` or delete `api_tokens` in a controller.

### 4. Move test failure injection to the transaction handle

Once the write runs on `tx`, a mock on `db.exec` no longer intercepts it. Run the real
transaction and hand the callback a proxy that fails only the target statement:

```ts
let realTransaction = db.transaction.bind(db)
t.mock.method(db, 'transaction', (async (callback: (tx: Database) => Promise<boolean>) =>
  realTransaction(async (tx) => {
    let proxy = new Proxy(tx, {
      get(target, prop, receiver) {
        if (prop === 'exec') {
          return async (statement: unknown, values?: unknown[]) => {
            let text =
              typeof statement === 'string'
                ? statement
                : statement && typeof statement === 'object' && 'text' in statement
                  ? String((statement as { text: unknown }).text)
                  : ''
            if (text.includes('INSERT INTO audit_logs')) {
              throw new Error('audit unavailable')
            }
            return (target.exec as (s: unknown, v?: unknown[]) => Promise<unknown>)(
              statement,
              values,
            )
          }
        }
        let value = Reflect.get(target, prop, receiver)
        return typeof value === 'function' ? value.bind(target) : value
      },
    }) as Database
    return callback(proxy)
  })) as typeof db.transaction)
```

Then assert both the mutation and the audit row rolled back. Only update such a test when it
pins the old injection point; the expected status/behavior should stay the same.

### 5. Leave irreducible best-effort seams annotated

`logAdminAction` remains only where there is no app mutation transaction to join:

- Mastra's thread store uses its own pool (`app/utils/mastra-memory.ts`), so chatlog delete
  and claim cannot share `context.db`'s transaction.
- Support-agent callbacks run after the stream settles; the request transaction is gone.
- Bulk week generation tolerates per-resource insert errors; wrapping the loop in one
  Postgres transaction would abort it after the first caught error.

Add a one-line comment at each remaining call naming the reason. Do not claim fail-closed
atomicity for a write that lives in another pool.

### 6. Verify the parity matrix

For every writer of the same state (admin toggle, admin edit, lock, unlock, cancel):

- a real transition moves `updated_at`, bumps `token_version` by exactly one, and writes
  exactly one audit row;
- a retry changes none of the three;
- an audit failure rolls the mutation back and surfaces the surface's existing error path
  (JSON 500, frame re-render, or flash/PRG), not a new response shape.

## When to Use

- Converting `logAdminAction(context.db, …)` to `logAdminActionStrict(tx, …)`.
- Adding a conditional state-transition helper (`disabled_at`, status, ownership) that must
  be retry-safe.
- A test mocks `db.exec` but the code moved into `db.transaction`, or you need to prove an
  audit failure rolls a mutation back.
- An audit insert fails with a foreign-key error after the referenced row was deleted.

## Related

- `references/remix3-data-table/writes-and-rows.md` — `affectedRows` and write-result shapes.
- `references/remix-controllers/route-contract-and-controllers.md` § "Idempotent row
  actions" — submit the desired state, skip the no-op write/audit/token bump.
- `docs/adr/adr-006-one-write-policy-per-aggregate.md` — the repo-level decision.
