# Data-Table Writes and Typed Rows

Consolidated from: `write-returning.md`, `partial-writes-and-hooks.md`, `row-adapter.md`. Each section keeps the original app seams and traps; vendor API detail stays in the installed guides and package READMEs.

## Return the Row You Wrote (data-table RETURNING)

**Extracted:** 2026-10-14  
**Context:** A write helper needs the inserted/updated row (to return to the caller, or to detect an optimistic-concurrency miss) and is about to add a follow-up `findOne`.

### Problem

`data-table` writes have several return shapes, and the wrong one costs a round-trip or hides a miss:

- `db.create(table, values, { returnRow: true })` returns the inserted row (capability-gated `RETURNING`; the plain form returns `WriteResult`).
- `db.createMany(table, values, { returnRows: true })` returns the inserted rows (MySQL lacks `returning` and throws `DataTableQueryError`).
- `db.update(table, pk, changes)` returns the updated row, but **throws** `DataTableQueryError` when the target is missing.
- `db.query(table).where(...).update(changes, { returning: '*' })` returns `{ rows }` and does **not** throw on zero matched rows.
- `db.updateMany(table, changes, { where })` returns `WriteResult` only; it has no `returning` option.

### Solution

#### 1. Ask for the row at write time

```ts
let created = await db.create(notifications, values, { returnRow: true })

let result = (await db.query(lists).where(updateWhere).update(fields, {
  returning: '*',
})) as { rows: Array<Record<string, unknown>> }
let updated = result.rows[0]
if (updated === undefined) {
  // no row matched the WHERE: a missing row, or a stale If-Match predicate
}
```

`rows[0] === undefined` is the miss signal for the query-builder form; the `db.update` helper throws instead, so use `.update(..., { returning: '*' })` when "no match" is an expected branch (optimistic concurrency, ownership-scoped writes).

#### 2. Returned write rows already ran `afterRead`

The vendor README: "`afterRead` runs for each loaded row (root rows, eager-loaded relation rows, and write-returning rows)." A repo adapter applied on top must be idempotent:

```ts
function parseRow(row) {
  let list = row.list
  if (typeof list === 'string') list = JSON.parse(list) // may already be parsed
  return { id: Number(row.id), updated_at: Number(row.updated_at), list, ... }
}
```

Do not assume a returned row is raw: int8 columns are already numbers and json columns may already be parsed.

#### 3. Keep only the observation the conflict path needs

In `patchList`, `returning: '*'` removes the trailing `findOne`, but the `If-Match` path still needs one read: it compares `updated_at` before writing and builds the 409 `current` payload. Only the read of the row you just wrote is redundant.

#### 4. Gate on the capability

`createPostgresDatabase`/`createSqliteDatabase` report `returning: true`; MySQL reports `returning: false`. Branch or document Postgres-only when both must be supported.

### Related

- `references/remix3-data-table/writes-and-rows.md` — narrowing `unknown` json/bigint columns from typed results
- `database-gotchas` — int8/int4 wire types (`references/remix3-data-table/queries.md`)

## Partial Writes vs Table Hooks (`beforeWrite` → `validate`)

**Extracted:** 2026-10-31  
**Revalidated:** 2026-12-15 against preview release `v0.0.20261215-main-8c0f8106` / source `8c0f8106` (`@remix-run/data-table` 1.1.0; `src/lib/database/write-lifecycle.ts:271-340`).  
**Context:** A `table()` definition combines a `beforeWrite` normalizer with a `validate` hook, and callers issue partial updates (`db.update`, PATCH/PUT bodies). Extracted while reviewing guide ch. 8 against `app/data/schema.ts` (`appointments`, `appointofferings`).

### Problem

`validate` does not receive the caller's payload. The driver runs `beforeWrite`, re-normalizes its returned `{ value }`, and only then calls `validate` with that normalized payload (`@remix-run/data-table` at preview release `v0.0.20261215-main-9e2ac05c`, `src/lib/database/write-lifecycle.ts:271-340`; vendor README: `Write order is beforeWrite -> validate ...` and `Write payloads are partial objects`). Hooks are synchronous and cannot read the stored row, so a partial payload is all `validate` sees.

Three failure modes:

1. **Dead validation on derived/stripped columns.** An `appointments`-style `beforeWrite` folds `start_min`/`end_min` into `during` and deletes the pair. A `validate` that checks `value.start_min`/`value.end_min` therefore always sees `undefined` and silently passes; only the DB CHECK remains. Validate the derived column instead.
2. **One-sided partial update throws.** A `beforeWrite` that enforces a pair (`if exactly one bound is present → throw`) rejects a legitimate one-sided update (`PATCH { start_min }`) with `DataTableConstraintError` before `validate` runs — surfacing as an unhandled 500. Merge the stored counterpart at the data-layer boundary.
3. **Required fields reject every update.** A `validate` that unconditionally requires create-only fields (`resource_id`, `day`, `during`) fails every partial `db.update` with `DataTableValidationError`. Gate each requirement on `operation === 'create'` — hook context is exactly `{ operation: 'create' | 'update' }` (README), even though the write methods include `insert`/`upsert`/`*Many`.

### Solution

#### 1. Validate the derived column, not the stripped inputs

In `app/data/schema.ts` (`appointments`), `beforeWrite` folds `start_min`/`end_min` into `during` and deletes the pair; `validate` checks `during` (not the stripped inputs) and keys issues back to `start_min`/`end_min` for the form.

#### 2. Merge one-sided pair updates before writing

```ts
// app/data/appointments.ts — updateAppointment
if (input.start_min !== undefined || input.end_min !== undefined) {
  update.start_min = input.start_min ?? existing.start_min
  update.end_min = input.end_min ?? existing.end_min
}
```

`existing` is the row already read for the ownership/24h guard; both computed columns are on it. At the request boundary, check the **merged** pair (`parsed.value.start_min ?? current.start_min`, same for `end_min`) against `MINIMUM_DURATION` and return a 400 — see `app/actions/appointment/controller.tsx`. This catches a merged 5-minute slot before it reaches the hook.

#### 3. Gate required checks on create

In `app/data/schema.ts` (`appointofferings`), gate `resource_id`/`day`/`during` on `operation === 'create'`; a partial `db.update` then passes.

If a rule must hold for every write regardless of partiality, put it in SQL (CHECK/exclusion) — a synchronous hook cannot see the stored row.

## `afterRead` Hooks Must Guard Projection Rows

**Extracted:** 2026-12-15 (guide ch. 8 re-audit at pin `9e2ac05c`)  
**Revalidated:** 2026-12-15 against preview release `v0.0.20261215-main-8c0f8106` / source `8c0f8106` (vendor README `node_modules/remix/src/data-table/README.md:319`: "`afterRead` receives the current read shape, which may be partial/projection rows; guard field access accordingly").

### Problem

`afterRead` runs for every loaded row, including rows projected by
`db.query(table).select('id', 'title')`. The app's `lists.afterRead` and
`offeringConfigs.afterRead` normalized JSONB columns by assigning them
unconditionally (`next.list = toListItems(next.list)`, `next.rules = {}`), so a
projection that omitted the JSON column came back with a fabricated `list: []`
or `rules: {}` key. The vendor README example guards with `if (!('amount' in
value)) return { value }`.

### Solution

- Wrap JSON normalization in a presence check before touching the field:

```ts
afterRead({ value }) {
  let next = decodeInt8Fields(value, 'created_at', 'updated_at')
  if ('list' in next) {
    // unwrap legacy JSONB text and normalize elements
    next.list = toListItems(next.list)
  }
  return { value: next }
}
```

- `decodeInt8Fields` is already projection-safe: it only rewrites fields whose
  value is a string and never adds missing keys. `appointments` /
  `appointofferings` `afterRead` only assign `during` when
  `formatDuringRange` returns a defined value, so they are safe too.
- Regression: `app/data/schema.test.ts` §"afterRead leaves projected rows
  without the JSON column untouched" (runs inside a rolled-back transaction and
  asserts the projected row has only the selected keys).

## Narrow Unknown Columns at One Row Adapter

**Extracted:** 2026-09-04  
**Revalidated:** 2026-12-15 against preview release `v0.0.20261215-main-8c0f8106` / source `8c0f8106` (`@remix-run/data-table` 1.1.0).

### Problem

Even the **typed query API** — `db.findMany`, `db.findOne`, `db.create(..., { returnRow: true })` — returns `TableRow<typeof table>` where json and bigint columns are typed `unknown`. In `@remix-run/data-table`, `ColumnBuilder<output = unknown>` and `column.json()` / `column.bigint()` return the default builder, so their `ColumnOutput` is `unknown` (`dist/lib/column.d.ts`). Builders such as `integer()/text()/enum()` carry concrete types (`number`/`string`/union):

```ts
// TableRow<typeof lists>:
//   id: number, title: string, description: string,
//   list: unknown,       // c.json() → ColumnBuilder<unknown>
//   created_at: number,  // repo bigint() helper already casts to number
let rows = await db.findMany(lists, { ... })   // Array<TableRow<typeof lists>>
let out: ListRow[] = rows                      // ❌ unknown not assignable to ListRow['list']
```

Symptoms that lead here: `list: unknown` not assignable, repetitive `as unknown as ListRowData[]` at each `db.findMany`/`db.findOne`, or two hand-written row interfaces for one entity (a `...Row` in the data module and a `...RowData` in the UI page) silently drifting apart.

### Solution

Own one canonical row interface where the rows are produced, then narrow the vendor `unknown` columns at a **single** adapter boundary. Callers stop casting.

1. **Consolidate duplicate interfaces.** Replace the data-module row type and the UI-page row type with one `interface ListRow` in the module that produces the rows (e.g. `app/data/admin-lists.ts`); import that type everywhere instead of re-declaring it.

2. **Export one adapter** that takes the raw `TableRow<typeof table>` and returns the canonical row, narrowing `unknown` columns with guards:

```ts
import { rawSql, type Database, type TableRow } from 'remix/data-table'
import type { lists } from './schema.ts'   // type-only: 'lists' appears only in `typeof`, else lint/verbatimModuleSyntax errors

export function toListRow(row: TableRow<typeof lists>): ListRow {
  return { id: row.id, title: row.title, description: row.description,
           list: toListItems(row.list),           // narrow the unknown json column
           created_at: row.created_at, updated_at: row.updated_at }
}
```

3. **Route every typed-API result through it** — no casts at call sites:

```ts
let rows = (await db.findMany(lists, { ... })).map(toListRow)
let editRow = found ? toListRow(found) : null
```

Adjacent gotchas this fixes in the same stroke:
- `TableRow<typeof table>` needs the **table value only in a type position**, so import it `import type { table }`; `@typescript-eslint/consistent-type-imports` (and `verbatimModuleSyntax`) errors otherwise.
- Keep guards inside the adapter (`Array.isArray` + per-element `typeof` checks for json arrays) — it's the boundary, so it's the one place to be defensive.
- **A JSONB object does not preserve insertion/key order.** PostgreSQL stores `jsonb` object keys sorted by length then byte value, so a weekday map written as `{monday, tuesday, …, sunday}` is read back as `{friday, monday, sunday, tuesday, saturday, thursday, wednesday}`. Iterating `Object.entries(rules)` therefore renders a shuffled week. The adapter must normalise to a fixed order (a canonical key list), never trust the object's key order. Measured on `/verwaltung/offering-configs` (rules jsonb) and fixed by `summarizeWeek()` in `app/ui/admin-offering-configs-page.tsx`.
- With `exactOptionalPropertyTypes`, build optional fields conditionally (`...(cond ? { done: x } : {})`) rather than assigning `undefined`.
- If the table declares bigint via a repo `bigint()` helper cast (`c.bigint() as unknown as ColumnBuilder<number>`), timestamps are already `number`; a raw `c.bigint()` yields `unknown` and needs narrowing too.

### Related

- `queries.md` (this index) — the write-side counterpart: `c.json()` serializes once, so do not pre-`JSON.stringify` values
- `database-gotchas` — decoding `db.exec` rows with wire-honest zod schemas, the raw-SQL sibling of this adapter (`references/remix3-data-table/queries.md`)
- `typescript-gotchas` (`dev-gotchas/references/typescript-gotchas/type-system.md`) — building optional fields under `exactOptionalPropertyTypes`

## When to Use

- A write helper does `INSERT … RETURNING id` and then re-selects the full row.
- A write helper does `updateMany`/`update` and then `findOne` to return the updated row.
- An optimistic-concurrency (If-Match/ETag) update must know whether its predicate matched.
- You are about to hand-write `RETURNING` in raw SQL where a typed helper exists.
- A `validate` hook reads a column that `beforeWrite` derives, renames, or deletes — the check silently never fires.
- A one-sided update of a paired invariant (`start`/`end`, `min`/`max`, `from`/`to`) throws `DataTableConstraintError` from `beforeWrite` or returns a 500.
- Adding required-field checks to a table whose rows are also partially updated (`db.update`, `updateMany`, PATCH handlers).
- Reviewing a data-table write path for validation completeness.
- A `.select(...)` projection comes back with a fabricated JSON column/default from an `afterRead` hook.
- `db.findMany` / `db.findOne` / `db.create(returnRow)` results won't assign to a concrete UI/props row type without `as unknown as`.
- Two hand-written row interfaces describe the same entity (data layer vs UI layer) and drift.
- You want a single, checked boundary where remix/data-table's `unknown` json/bigint columns are narrowed, instead of casts scattered across call sites.
