# ADR-006: One write policy per aggregate

**Status:** Accepted · **Date:** 2026-11-30

## Context

The review found no aggregate owner: list items had one schema in the editor and
another in the REST API, disabled-user writes were open-coded in five places
with drifting token/updated-at behavior, and privileged writes often wrote their
audit row after the mutation had already committed (best effort). Those are not
independent bugs; each one is a second copy of a write policy.

Two concrete inconsistencies motivated this decision:

- `PUT /api/lists/:id` could drop `done`/`priority`/`due`/`tags`/`updatedAt`
  because the API validated a different item shape than the editor.
- The five `disabled_at` writers disagreed about `updated_at` and
  `token_version`, so the same admin action produced different session and
  timestamp outcomes depending on which surface ran it.

## Decision

Each aggregate owns its writes in one place, and every surface calls that place:

1. **Lists have one item schema.** `app/actions/lists/list-input.ts` is the
   single item shape used by the editor and `PUT /api/lists/:id`; projections
   may differ, but a write never redefines the schema.
2. **User disabled state has one data-layer policy.**
   `setUserDisabled(db, { id, disabled, now? })` in `app/data/admin-users.ts` is
   the only writer of `disabled_at`. Disabling and enabling both move
   `updated_at` and bump `token_version`, and the conditional update makes a
   retry a no-op. Admin toggle, admin edit, lock, unlock and cancel all call it.
3. **Appointment deletion has one data-layer policy.**
   `deleteAppointmentsForUser(db, { userId, resourceId?, fromDate? })` in
   `app/data/appointments.ts` is the only bulk deletion for a user; the cancel
   and delete-appointments workflows differ only in the options they pass.
4. **Privileged writes audit strictly in the mutation transaction.**
   `logAdminActionStrict(tx, …)` runs inside the same `db.transaction` as the
   state change, so an audit failure rolls the mutation back. Best-effort
   `logAdminAction` survives only where there is no app transaction to join
   (Mastra's separate thread store, post-stream support-agent callbacks, and
   error-tolerant bulk week generation); each remaining call site says why.

The data helpers take a `Database`, so the caller decides the transaction and
the helper never opens one. That keeps route/workflow transaction boundaries
visible without a generic service layer.

## Alternatives considered

- **Per-surface SQL with shared conventions.** The status quo. It lost because
  every new surface has to remember the token bump, the timestamp movement and
  the audit ordering, and the review already found three surfaces that did not.
- **Database triggers for `updated_at`/`token_version`.** A trigger would hide
  the policy from the application and split it across migrations; it also cannot
  write the audit row with the acting admin's identity and request context.
  Transactional audit is an application concern.
- **A generic read/write service layer.** Rejected for this phase: reads are
  already thin projections with surface-specific filters and sorts, and moving
  them would add indirection without removing a second write policy.
- **A shared `withAudit()` wrapper for every action.** Rejected because the
  response error paths differ per surface (JSON, frame re-render, flash/PRG);
  the transaction must stay inside the existing error handling, not replace it.

## Consequences

**Positive:** one place to change a user-state or appointment-deletion rule; a
retry cannot silently re-bump credentials; a committed privileged mutation
always has its audit row or did not commit; and the list editor/API cannot drift
again without failing a test.

**Negative:** the audit write is now on the request's critical path, so an
`audit_logs` outage fails privileged mutations instead of losing the trail
silently. That is deliberate. The Mastra thread store remains outside this
guarantee until its writes share the app database connection.

## Enforcement

- `app/actions/lists/list-input.ts` is shared by the editor and REST API and is
  covered by the GET→PUT round-trip test.
- `app/data/admin-users.test.ts` covers disable/enable, idempotent retries and
  caller rollback; the admin-users and Mastra workflow tests cover the four
  transition paths and audit rollback.
- `app/data/appointments-queries.test.ts` covers the count, resource and
  `fromDate` scopes.
