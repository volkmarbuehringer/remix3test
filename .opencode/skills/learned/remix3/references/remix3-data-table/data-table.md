# Data-Table Queries, Writes, and Write Policy

**Consolidated:** 2026-12-17 from `queries.md`, `writes-and-rows.md`, `transactional-audit-and-write-policy.md`.

Consolidated from: `query-patterns.md`, `raw-sql-sort-filter.md`, `sql-array-and-json-values.md`, `raw-sql-wire-honest-rows.md`. Each section keeps the original app seams and traps; vendor API detail stays in the installed guides and package READMEs.

## Data-Table Query Patterns (IN lists, sorting, counts)

**Source:** consolidated from `remix3-data-table-array-in-clause`, `remix3-data-table-dynamic-sort-order-by`, `remix3-data-table-count-with-typed-where`  
**Extracted:** 2026-07-13 … 2026-08-26  
**Context:** Typed `db.findMany`/`db.count`/`paginate` patterns used by admin grids. For raw SQL see `data-table.md`; for row adapters see `data-table.md`.

### Multi-ID filters: `inList()`

Passing an array to a `WhereObject` fails:

```ts
await db.findMany(lists, { where: { id: [1, 2, 3] } })
// DataTableDatabaseError: invalid input syntax for type integer
```

`normalizeWhereInput` expands each key with `eq(column, value)`, so `{ id: [1, 2, 3] }` becomes `eq('id', [1, 2, 3])` — one `=` comparison whose value is an array.

Use the vendor operator from `remix/data-table/operators`, passed as the whole `where` value:

```ts
import { inList } from 'remix/data-table/operators'

let result = await db.findMany(lists, {
  where: inList('id', ids),
})
```

`inList(column, values)` builds an `IN` predicate (`valueType: 'value'`), so the adapter expands a proper clause. The subpath export and its types are the authority — the installed `src/data-table/README.md` has no "Operators" section.

**Predicate branding (source `d0a8767a`, #12508):** only values returned by the operator helpers are predicates. They are registered in an internal `WeakSet` and frozen (including `in`/`notIn` value arrays); a plain object is always a `WhereObject` equality filter, even when it carries a `type` key, and `join()`/predicate normalization throw on an unbranded predicate. Build every predicate with `eq`/`and`/`or`/`ilike`/`inList` from `remix/data-table` — never hand-write `{ type: 'comparison', ... }`.

**Input order is not preserved** — rows come back in table order. If exact input order matters, use `db.exec` with `array_position($1::integer[], id)` (see `data-table.md`); no app route currently needs this.

### Dynamic sort column in `orderBy`

`db.findMany(table, { orderBy })` types the column as `SingleTableColumn`, so a `string` from `parseSort` fails typecheck:

```
TS2322: Type '[string, "asc" | "desc"]' is not assignable to type 'OrderByTuple<...>'
```

The query would run fine at runtime; this is type-only.

Narrow the column to a whitelist-derived union and cast, not `as any`:

```ts
const SORTABLE_FIELDS = ['id', 'title', 'description', 'created_at', 'updated_at'] as const
type ListSortColumn = (typeof SORTABLE_FIELDS)[number]

// opts.column came from parseSort(url, { allowedColumns: SORTABLE_FIELDS, ... })
let rows = await db.findMany(lists, {
  limit,
  offset: opts.offset,
  orderBy: [
    [opts.column as ListSortColumn, opts.direction],
    ['id', 'desc'],
  ] as const,
})
```

- `as const` on the tuple produces the literal union.
- Cast to the union (not `any`) — the runtime whitelist already validated the column.
- Add the stable `['id', 'desc']` tiebreaker so pagination is deterministic.
- Raw SQL follows the same discipline: interpolate only a validated column.

### Counting filtered rows with a typed `where`

`db.count` is narrower than `findMany`/`paginate`:

```ts
export type SingleTableWhere<table extends AnyTable> = WhereInput<SingleTableColumn<table>>
export type CountOptions<table extends AnyTable> = { where?: SingleTableWhere<table> }
async count<table extends AnyTable>(table: table, options?: CountOptions<table>): Promise<number>
```

A shared predicate typed as `WhereInput` therefore fails:

```
TS2345: Argument of type '{ where: WhereInput; } | undefined' is not assignable to parameter of type 'CountOptions<...>'
```

Type the predicate and its conditions against the table:

```ts
import { and, or, ilike, type SingleTableWhere } from 'remix/data-table'

function buildClientsFilterPredicate(...): SingleTableWhere<typeof clients> | undefined {
  let conditions: SingleTableWhere<typeof clients>[] = []
  // ...
  return and(...conditions)
}

let where = buildClientsFilterPredicate(filter, status)
let total = await db.count(clients, where ? { where } : undefined)
```

The narrower type is still assignable to `paginate()`/`findMany`'s `WhereInput`.

`paginate()` returns only `{ items, hasMore }`; issue a second count with the same `where`:

```ts
let { items: rows, hasMore } = await paginate(db, clients, { pageSize, page, orderBy, where })
let total = await db.count(clients, where ? { where } : undefined)
return { rows, hasMore, total }
```

When `renderGridFormError` loads rows, let its `loadRows` result carry the optional `total`; loaders that do not count leave it `undefined`. Reference: `app/actions/client/controller.tsx` (`buildClientsFilterPredicate`, `loadGridData`), `app/ui/admin-grid-error.tsx`, `app/actions/client/page.tsx`/`grid-page.tsx`.

### Pagination bounds: safe integers before `LIMIT`/`OFFSET`

**Revalidated:** 2026-12-26 against preview release `v0.0.20261221-main-9ab112e2` / source `9ab112e2`.

`paginate()` and every raw-SQL grid pass their offset to PostgreSQL as a bigint.
`Number('1e30')` is finite and `Math.floor(Number('1e30'))` is still `1e30`, but
PostgreSQL rejects it (`invalid input syntax for type bigint`), so a
`?offset=1e30` request becomes a 500. `Number('1.5')` is also accepted by
`Number.isFinite` and 500s an int4 `WHERE id = $1`.

- Parse untrusted offsets/pages with `app/utils/query-params.ts`
  (`parseOffsetParam`, `parsePageParam`): only a non-negative safe integer is
  accepted, everything else falls back to `0`/`1`.
- Use `parseId` for every id-shaped query/form/route param before it reaches SQL;
  `Number.isFinite`/`Math.floor` are not validation.
- `parseLimitParam(raw, defaultValue, max)` (`app/utils/query-params.ts`) accepts
  only positive safe integers and clamps to `max`; a fractional `?limit=1.5`
  otherwise reaches `LIMIT $n` as `2.5` and 500s `/api/lists` and
  `/lists/targets`.
- Comma lists and load params still need per-item parsing: `/lists?ids=1.5,1e30`
  and `/lists?load=1.5` must split/map through `parseId`, not `Number` +
  `Number.isFinite` (which accepts both fractional and unsafe integers).
- `parseIntegerParam` (incidental numbers such as report1 `year`/`month`) and
  `parseTimestampParam` (epoch-ms `week_start` on `/appointments/new`) close the
  same hole; the timestamp helper also rejects values `new Date(ms)` cannot
  represent, preventing both SQL bigint errors on `NaN`/`1e21` and
  `toISOString()` `RangeError`s on forged `day_start` values.
- Form/JSON ids need the same whole-number guard: `coerce.number()` /
  `s.number()` accept `1.5`, so id fields refine
  `Number.isSafeInteger(n) && n > 0`. Raw-SQL writes that rely on foreign keys
  also need an existence check before the write (`/verwaltung/offerings`,
  `/verwaltung/appointments`, `/appointments/new` step 2) or a missing row
  becomes an unhandled FK 500. Fractional JSON appointment fields (`resource_id`,
  `date`, `start_min`, `end_min`, `typeId`) hit bigint/int4/range casts.
- `paginate()` clamps `page`/`pageSize` defensively, but the controller boundary
  is still the first line (`gridOffset`, `gridStateOffset`, `?editing=`,
  `?deleting=`, `?user_id=`).
- Regression: `app/input-validation.test.ts` (real router, every grid plus
  report1/uploads/lists/wizard/appointment JSON) and
  `app/actions/api/lists/controller.test.ts` for the API limit.

### Single-row relation loading

The app keeps filtered/sorted grids on raw SQL, but a **single-row edit load**
can use the table API's relation loader:

- `app/data/offering-configs-queries.ts` defines
  `belongsTo(offeringConfigs, resources, { foreignKey: 'resource_id' })` and
  `getOfferingConfig()` calls
  `db.find(offeringConfigs, { id }, { with: { resource: relation } })`.
- The relation runs the target table's `afterRead` hooks and returns
  `resource: Resource | null`; map its fields into the existing row adapter
  rather than casting the joined shape.
- Keep `db.find(..., { with })` for a keyed single row. A paginated grid that
  filters/sorts on joined columns still needs the raw-SQL path (and its wire
  schema), because the relation loader does not replace the app's dynamic
  sort/filter whitelist.
- Regression: `app/data/offering-configs-queries.test.ts` asserts the joined
  `resource_name`/`resource_description` against the stored resource.

## Safe Raw-SQL Sort + Filter

**Extracted:** 2026-09-05  
**Revalidated:** 2026-12-26 against preview release `v0.0.20261221-main-9ab112e2` / source `9ab112e2` (`compileOrderByDirection` still at `src/lib/sql-helpers.ts:37`) — direction compilation is vendor-covered by `compileOrderByDirection()` (`remix/data-table/sql-helpers`, added upstream in #11838; #12276 added the shared clause compilers `compilePredicate()`/`compileFromClause()`/`compileWhereClause()`/`compileHavingClause()`/`compileGroupByClause()`/`compileOrderByClause()`/`compileLimitOffsetClause()`/`compileReturningClause()` for custom adapters — the app's raw-SQL grids still need only the direction helper).

### Problem
A raw-SQL grid (`db.exec` + `queryRows`/`queryRow` + the `sql` tag) has no typed `orderBy`/`where` object, so sort and filter columns come straight from the URL (`?sort=`, `?filter=`). Two hazards:

1. Column identifiers cannot be parameterized. `sql\`ORDER BY ${col}\`` interpolates the column as a literal value, not an identifier — and interpolating it unvalidated opens SQL injection.
2. Passing optional `sortColumn`/`filter` through layered functions hits `exactOptionalPropertyTypes: true` — `string | undefined` is not assignable to `sortColumn?: string`.

### Solution
#### 1. Whitelist columns and build ORDER BY as a `rawSql` fragment
`rawSql` returns a `SqlStatement`; interpolating it into the `sql` tag appends its text and values verbatim. Validate the column before emitting it, fall back to the store default on anything invalid, and add an `id` tiebreaker in the same direction so pagination is stable across ties.

Compile the direction with the vendor `compileOrderByDirection()` from `remix/data-table/sql-helpers` — do not hand-roll `x === 'asc' ? 'ASC' : 'DESC'`. It normalizes `asc`/`desc` case-insensitively and throws a `TypeError` on anything else, so an invalid runtime value fails loudly instead of silently coercing to the fallback branch. When the direction parameter is optional, pass the previous default explicitly (`compileOrderByDirection(direction ?? 'desc')`) so an omitted value keeps its old behavior while a bogus value still throws.

```ts
import { compileOrderByDirection } from 'remix/data-table/sql-helpers'

export const UPLOAD_SORT_FIELDS = ['id', 'filename', 'mime_type', 'size', 'created_at'] as const

function orderByStatement(sortColumn: string, sortDirection: 'asc' | 'desc'): SqlStatement {
  if (!(UPLOAD_SORT_FIELDS as readonly string[]).includes(sortColumn)) {
    return rawSql('ORDER BY created_at DESC, id DESC') // invalid column → safe default
  }
  let dir = compileOrderByDirection(sortDirection)
  return rawSql(`ORDER BY ${sortColumn} ${dir}, id ${dir}`)
}
```

#### 2. Build WHERE (ownership + filter) the same way — all values parameterized
A numeric filter matches the id exactly; any other term does a case-insensitive substring match on the text columns. Every value goes through a `?` placeholder in `rawSql`.

```ts
function whereStatement(userId?: number, filter?: string): SqlStatement {
  let conditions: string[] = []
  let values: unknown[] = []
  if (userId !== undefined) { conditions.push('uploaded_by = ?'); values.push(userId) }
  let trimmed = filter?.trim()
  if (trimmed) {
    if (/^\d+$/.test(trimmed)) { conditions.push('id = ?'); values.push(Number(trimmed)) }
    else { conditions.push('(filename ILIKE ? OR mime_type ILIKE ?)'); values.push(`%${trimmed}%`, `%${trimmed}%`) }
  }
  return conditions.length ? rawSql(`WHERE ${conditions.join(' AND ')}`, values) : rawSql('')
}
```

#### 3. Compose them into one statement; the `sql` tag aligns placeholders for you
The `sql` tag walks the template, appending each nested `SqlStatement`'s text and its `values`, so `?` placeholders and the values array stay aligned across the whole statement. Only statements created by the same loaded `sql`/`rawSql` copy inline (the module tracks them in a `WeakSet`); copied/deserialized/other-copy statements bind as one parameter, so rehydrate them with `rawSql(statement.text, statement.values)`. Drop the manual `WHERE uploaded_by = $1` / `ORDER BY ...` branches.

**Arrays are not values in the `sql` tag (`#12332`, 3.3.0+):** an interpolated array expands into `(?, ?)` and an empty array throws. Use `` in ${ids} `` for an IN list, or wrap a whole array parameter in `rawSql('?', [ids])` for `= ANY(...)`. See `data-table.md`.

```ts
let where = whereStatement(userId, filter)
let orderBy = orderByStatement(sortColumn, sortDirection)
let rows = await queryRows(
  db,
  sql`SELECT id, filename, mime_type, size, created_at FROM uploads ${where} ${orderBy} LIMIT ${limit} OFFSET ${offset}`,
  uploadRowSchema,
)
```

#### 4. Widen pass-through optionals for `exactOptionalPropertyTypes`
`exactOptionalPropertyTypes: true` rejects `string | undefined` passed to `sortColumn?: string`. Widen the target optional type to accept `| undefined` (keep the `?? default` in the destructure).

```ts
opts: { sortColumn?: string | undefined; sortDirection?: 'asc' | 'desc' | undefined; filter?: string | undefined } = {}
// let { sortColumn = 'created_at', sortDirection = 'desc', filter } = opts
```

#### 5. Let the count reflect the filter
`countUploads` must use the same `where` fragment so the pagination ("Seite X von Y") matches the filtered set, not the table total.

```ts
let total = await countUploads(db, userId, filter) // uses whereStatement(userId, filter)
```

### Related
- `data-table.md` (this index) — the typed `db.findMany({ orderBy })` TS2322 counterpart (same whitelist discipline)
- `data-table.md` (this index) — `inList` / `= ANY($1)` multi-ID filter
- `data-table.md` (this index) — 3.3.0 array interpolation (`in ${ids}`, `rawSql('?', [ids])`) and `c.json()` write serialization
- `database-gotchas` — decoding `db.exec` rows with wire-honest zod schemas (`references/remix3-data-table/data-table.md`)
- `typescript-gotchas` (`dev-gotchas/references/typescript-gotchas/type-system.md`) — the general `exactOptionalPropertyTypes` widening pattern

## SQL Array Interpolation and JSON Column Values

**Extracted:** 2026-11-19  
**Revalidated:** 2026-12-26 against preview release `v0.0.20261221-main-9ab112e2` / source `9ab112e2` (the same #12332/#12335/#12337 rules shipped in `remix` 3.3.0).

**Semver warning:** `@remix-run/data-table` shipped both changes in **1.1.0** — array expansion and `column.json()` encoding as *minor* changes, same-copy fragment tracking as a *patch*. The changelog explicitly warns that composed statements "may now return different results or raise driver errors", so treat a data-table minor/patch bump as potentially breaking and diff the changelog, not just the version.

### Problem

Two value rules changed at the 3.3.0 pin, and both fail at the database rather than at typecheck:

1. **`sql` expands an interpolated array into a parenthesized list** (`#12332`): `` sql`id in ${ids}` `` becomes `id in (?, ?)`. An empty array throws `TypeError: Cannot interpolate an empty array into SQL`.
2. **`column.json()` serializes every value with `JSON.stringify()`** (`#12337`), including strings. The old rule treated a string as pre-serialized JSON text; carrying that pattern forward double-encodes.

The app hit both during the bump: 81 server failures, all from five `ANY(${array}::type[])` sites and two manual JSON pre-serializations.

### Symptoms

| App code | Database error |
| --- | --- |
| `` sql`... id = ANY(${ids}::int[])` `` with 2+ ids | `cannot cast type record to integer[]` — the array became `(?, ?)` |
| same with exactly 1 id | `malformed array literal: "152"` — the array became `(?)`, one scalar |
| `beforeWrite` does `next.list = JSON.stringify(value)` on a `c.json()` column | `cannot get array length of a scalar` (`jsonb_array_length`) or `cannot extract elements from a scalar` (`jsonb_array_elements`) |
| `db.create(table, { rules: JSON.stringify(rules) })` on a `c.json()` column | `z.record` row schema: `expected record, received string` — the value is a JSON **string**, not an object |

### Solution

#### 1. Lists: `IN ${array}`; whole-array parameters: `rawSql('?', [array])`

For a multi-ID filter, let the tag expand the list (and guard the empty case yourself):

```ts
if (ids.length === 0) return []
let rows = await db.exec(sql`select id from uploads where id in ${ids}`)
// => select id from uploads where id in (?, ?), values: [1, 2]
```

To keep a PostgreSQL array as **one** parameter (the `= ANY($1::int[])` shape, including empty arrays), wrap it in a nested `rawSql` — this is the vendor README's pattern:

```ts
import { rawSql, sql } from 'remix/data-table'

let rows = await db.exec(
  sql`select id from uploads where id = ANY(${rawSql('?', [ids])}::int[])`,
)
// => select id from uploads where id = ANY(?::int[]), values: [ids]
```

Do **not** interpolate the array directly into `ANY(...)`: the expansion wins and turns the array into a record/scalar. Raw `db.exec(text, values)` still binds one value per placeholder, so `db.exec('... id = ANY($1::int[])', [ids])` remains correct and needs no change.

#### 2. Composed fragments: only same-copy `sql`/`rawSql` statements inline

`sql` now tracks template fragments in a module-local `WeakSet`. A statement from `sql`/`rawSql` in the same loaded package copy is inlined (text + values); a copied, JSON-round-tripped, hand-built, or other-copy statement is bound as **one parameter** (a record). Rehydrate it instead:

```ts
import { rawSql } from 'remix/data-table'

let statement = rawSql(copied.text, copied.values)
await db.exec(sql`select * from users where ${statement}`)
```

#### 3. JSON columns: pass JavaScript values, never pre-serialized strings

`c.json()` now stores `JSON.stringify(value)` for every non-null value. Write the value itself:

```ts
await db.create(lists, { ..., list: items })                 // ✅ serialized once by the column
await db.create(offeringConfigs, { ..., rules })             // ✅
await db.query(lists).where({ id }).update({ list: items })  // ✅
```

Keep `JSON.stringify` only where the value is a **raw SQL parameter with an explicit cast**, because the raw path bypasses column encoding:

```ts
await db.exec('insert into offering_configs (rules) values ($1::jsonb)', [JSON.stringify(rules)])
```

Reads: PostgreSQL `jsonb` arrives parsed (the mysql/sqlite drivers now decode json text through their `decodeValue` hook). Keeping a `typeof value === 'string'` parse in `afterRead` is harmless as a legacy-row fallback, but do not rely on it for new writes. Because a stale write path can nest one layer deeper, unwrap in a loop (`while (typeof value === 'string')`) and then normalize a non-container to the shape the caller expects (`[]` / `{}`); a single `if` lets a triple-encoded string or an object payload reach code that iterates it.

**Existing data:** rows written before 3.3.0 are single-encoded and read correctly. A row written on 3.3.0 with the old pre-serialization is double-encoded; detect it with `jsonb_typeof(column) = 'string'` and unwrap once (`(column #>> '{}')::jsonb`) if any such writes landed. This app ships that repair as `db/migrations/20261119120000_unwrap_double_encoded_json` — a per-row loop that only touches text starting with `[`/`{`, warns instead of aborting on unparseable text, and is a no-op on clean data. The read guards make the migration non-blocking: a missed row degrades to empty instead of a 500.

**Read-side guard:** every query that calls `jsonb_array_length(col)` / `jsonb_array_elements(col)` on user data must wrap the column in `CASE WHEN jsonb_typeof(col) = 'array' THEN col ELSE '[]'::jsonb END` (and a record column in the equivalent `'{}'` form). One malformed or double-encoded row otherwise 500s the whole page. `app/data/admin-lists.ts` and `app/data/lists.ts` both do this; keep the `SELECT` of a filtered page normalized too, or a strict row schema rejects the row before the SQL guard can help. Element drift is a separate axis: a valid array can still contain primitives or objects with a non-string `id`/`label`, so project elements instead of casting the array — this app drops primitives and blanks a missing `id`/`label` in `app/data/list-json.ts`.

### Related

- `data-table.md` (this index) — composing `WHERE`/`ORDER BY` fragments with `rawSql`
- `data-table.md` (this index) — narrowing the `unknown` json column on reads
- Vendor `node_modules/remix/src/data-table/README.md` §"Execute Raw SQL" — the canonical `any(${rawSql('?', [[...]])})` example and the one-value-per-placeholder rule for `db.exec(text, values)`

## When to Use

- A multi-ID filter (always `where: inList('id', ids)`); the error contains `ungültige Eingabesyntax für Typ integer` and a JSON-array string.
- `db.findMany`/`db.findOne` `orderBy` receives a `string` rather than a literal (`TS2322 ... OrderByTuple`).
- A shared filter predicate works for `findMany`/`paginate` but `db.count` rejects it with `TS2345`.
- A paginated grid needs a total row count.
- A raw-SQL grid (`sql`/`rawSql`/`db.exec`, not `db.findMany`) needs URL-driven sort and/or search-filter columns.
- You want safe dynamic `ORDER BY`/`WHERE` with whitelisted column identifiers and parameterized values.
- You're about to write an `ORDER BY … ${direction}` ternary — use the vendor `compileOrderByDirection()` from `remix/data-table/sql-helpers` instead of a hand-rolled `'ASC' : 'DESC'`.
- You're passing optional sort/filter params through layered functions and `tsc` complains under `exactOptionalPropertyTypes`.
- You are writing `` = ANY(${array}) `` or `in ${array}` in a `sql` tag on the 3.3.0+ pin.
- A `data-table` call accepts a `SqlStatement` built elsewhere (cached, copied, deserialized, or imported from another package copy).
- A `c.json()` column write still calls `JSON.stringify` from the pre-3.3.0 pattern, or a read errors with `array length/elements of a scalar`.
- A read computes counts over a `jsonb` array column that holds user data — guard it with the `jsonb_typeof` CASE before `jsonb_array_length`/`jsonb_array_elements`.
- A raw-SQL JSON write casts to `jsonb` — keep `JSON.stringify` there and nowhere else.

## Remix Data-Table: Wire-Honest Row Decoding for Raw SQL

### Problem

`db.exec` (raw SQL) returns `rows?: Record<string, unknown>[]` — untyped by design (vendor `data-table/src/lib/driver.ts`). Force-casting onto hand-written interfaces lets them silently drift from the real pg wire shape, and the compiler never notices because `unknown` accepts anything. Concrete drift found in this repo:

- `AppointmentRow.id` typed `string`, but the column is `int4` (SERIAL) → pg returns `number`
- `WebhookRequestRow.created_at` typed `number`, but the column is `int8` (BIGINT) → pg returns `string`
- Consumers compensate with workarounds like `parseInt(row.id, 10)` on a value that's already a number

There are two row universes that casts blur together:
- **Wire rows** — raw `db.exec` output, no `afterRead`/`parseIntFields` hooks applied, pg-native types
- **Domain rows** — the typed query API (`db.findMany`/`TableRow`), hooks applied, timestamps already `number`

### Solution

Wrap `db.exec` in a small helper that zod-parses every returned row (see `app/data/rows.ts` in this repo):

```typescript
import { z } from 'zod/v4'
import type { Database, SqlStatement } from 'remix/data-table'

export const int8Aggregate = z.coerce.number() // count/sum/min/max/avg over int8

export async function queryRows<Schema extends z.ZodType>(
  db: Database, statement: string | SqlStatement, schema: Schema,
): Promise<z.output<Schema>[]> { /* db.exec + schema.parse per row */ }

export async function queryRow<Schema extends z.ZodType>(
  db: Database, statement: string | SqlStatement, schema: Schema,
): Promise<z.output<Schema> | undefined> { /* first row or undefined */ }
```

Pass either the `sql` tag or `rawSql(text, values)` (for dynamically built SQL) as the statement. On a mismatch, throw an error naming the statement + row index so drift surfaces loudly in dev/test instead of shipping wrong data.

**Wire schema rules** (validate the pg shape; decode where the domain needs it):
- `int4` columns (id, `*_id`, `start_min`) → `z.number()`
- `int8` columns (timestamps, `date`) → `int8` (`z.coerce.number()`, `app/data/rows.ts`) — tolerates the pg string and yields a number for the domain layer
- Aggregates (`count(*)`, `min`/`max`/`sum`/`avg` over int8, `::numeric` results) → `int8Aggregate`
- **Check the baseline migration first** — not every `id` is int4: `webhook_requests.id` is `UUID` → `z.string()`
- JSONB columns → `z.record(...)` / `z.array(...)` / `z.unknown()`; opaque bytea → `z.custom<Buffer>()`

Replace hand-written interfaces with `type Row = z.output<typeof rowSchema>` — the schema is the single source of truth. When a consumer needs the *domain* shape (timestamps as numbers), decode wire rows then map explicitly:

```typescript
let rows = (await queryRows(db, sql`...`, wireSchema)).map(toDomainRow)
```

### When to Use

- Adding a new raw-SQL join/aggregate query and about to write `as unknown as SomeRow[]`
- A hand-written row interface has drifted from its SQL (typed `string`/`number` mismatch with the actual column type)
- The Mastra tool boundary: `db.exec(...).map((r: any) => ...)` — decode wire rows first, then map to the tool's output shape (int8 fields decode with the shared `int8` schema; see `database-gotchas/database-errors-and-migrations.md` § PostgreSQL Gotchas)

---

## Data-Table Writes and Typed Rows

Consolidated from: `write-returning.md`, `partial-writes-and-hooks.md`, `row-adapter.md`. Each section keeps the original app seams and traps; vendor API detail stays in the installed guides and package READMEs.

### Return the Row You Wrote (data-table RETURNING)

**Extracted:** 2026-10-14  
**Context:** A write helper needs the inserted/updated row (to return to the caller, or to detect an optimistic-concurrency miss) and is about to add a follow-up `findOne`.

#### Problem

`data-table` writes have several return shapes, and the wrong one costs a round-trip or hides a miss:

- `db.create(table, values, { returnRow: true })` returns the inserted row (capability-gated `RETURNING`; the plain form returns `WriteResult`).
- `db.createMany(table, values, { returnRows: true })` returns the inserted rows (MySQL lacks `returning` and throws `DataTableQueryError`).
- `db.update(table, pk, changes)` returns the updated row, but **throws** `DataTableQueryError` when the target is missing.
- `db.query(table).where(...).update(changes, { returning: '*' })` returns `{ rows }` and does **not** throw on zero matched rows.
- `db.updateMany(table, changes, { where })` returns `WriteResult` only; it has no `returning` option.

#### Solution

##### 1. Ask for the row at write time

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

##### 2. Returned write rows already ran `afterRead`

The vendor README: "`afterRead` runs for each loaded row (root rows, eager-loaded relation rows, and write-returning rows)." A repo adapter applied on top must be idempotent:

```ts
function parseRow(row) {
  let list = row.list
  if (typeof list === 'string') list = JSON.parse(list) // may already be parsed
  return { id: Number(row.id), updated_at: Number(row.updated_at), list, ... }
}
```

Do not assume a returned row is raw: int8 columns are already numbers and json columns may already be parsed.

##### 3. Keep only the observation the conflict path needs

In `patchList`, `returning: '*'` removes the trailing `findOne`, but the `If-Match` path still needs one read: it compares `updated_at` before writing and builds the 409 `current` payload. Only the read of the row you just wrote is redundant.

##### 4. Gate on the capability

`createPostgresDatabase`/`createSqliteDatabase` report `returning: true`; MySQL reports `returning: false`. Branch or document Postgres-only when both must be supported.

#### Related

- `references/remix3-data-table/data-table.md` — narrowing `unknown` json/bigint columns from typed results
- `database-gotchas` — int8/int4 wire types (`references/remix3-data-table/data-table.md`)

### Partial Writes vs Table Hooks (`beforeWrite` → `validate`)

**Extracted:** 2026-10-31  
**Revalidated:** 2026-12-26 against preview release `v0.0.20261221-main-9ab112e2` / source `9ab112e2` (`@remix-run/data-table` 1.1.0; `src/lib/database/write-lifecycle.ts:271-340`).
**Context:** A `table()` definition combines a `beforeWrite` normalizer with a `validate` hook, and callers issue partial updates (`db.update`, PATCH/PUT bodies). Extracted while reviewing guide ch. 10 against `app/data/schema.ts` (`appointments`, `appointofferings`).

#### Problem

`validate` does not receive the caller's payload. The driver runs `beforeWrite`, re-normalizes its returned `{ value }`, and only then calls `validate` with that normalized payload (`@remix-run/data-table` at preview release `v0.0.20261221-main-9ab112e2`, `src/lib/database/write-lifecycle.ts:271-340`; vendor README: `Write order is beforeWrite -> validate ...` and `Write payloads are partial objects`). Hooks are synchronous and cannot read the stored row, so a partial payload is all `validate` sees.

Three failure modes:

1. **Dead validation on derived/stripped columns.** An `appointments`-style `beforeWrite` folds `start_min`/`end_min` into `during` and deletes the pair. A `validate` that checks `value.start_min`/`value.end_min` therefore always sees `undefined` and silently passes; only the DB CHECK remains. Validate the derived column instead.
2. **One-sided partial update throws.** A `beforeWrite` that enforces a pair (`if exactly one bound is present → throw`) rejects a legitimate one-sided update (`PATCH { start_min }`) with `DataTableConstraintError` before `validate` runs — surfacing as an unhandled 500. Merge the stored counterpart at the data-layer boundary.
3. **Required fields reject every update.** A `validate` that unconditionally requires create-only fields (`resource_id`, `day`, `during`) fails every partial `db.update` with `DataTableValidationError`. Gate each requirement on `operation === 'create'` — hook context is exactly `{ operation: 'create' | 'update' }` (README), even though the write methods include `insert`/`upsert`/`*Many`.

#### Solution

##### 1. Validate the derived column, not the stripped inputs

In `app/data/schema.ts` (`appointments`), `beforeWrite` folds `start_min`/`end_min` into `during` and deletes the pair; `validate` checks `during` (not the stripped inputs) and keys issues back to `start_min`/`end_min` for the form.

##### 2. Merge one-sided pair updates before writing

```ts
// app/data/appointments.ts — updateAppointment
if (input.start_min !== undefined || input.end_min !== undefined) {
  update.start_min = input.start_min ?? existing.start_min
  update.end_min = input.end_min ?? existing.end_min
}
```

`existing` is the row already read for the ownership/24h guard; both computed columns are on it. At the request boundary, check the **merged** pair (`parsed.value.start_min ?? current.start_min`, same for `end_min`) against `MINIMUM_DURATION` and return a 400 — see `app/actions/appointment/controller.tsx`. This catches a merged 5-minute slot before it reaches the hook.

##### 3. Gate required checks on create

In `app/data/schema.ts` (`appointofferings`), gate `resource_id`/`day`/`during` on `operation === 'create'`; a partial `db.update` then passes.

If a rule must hold for every write regardless of partiality, put it in SQL (CHECK/exclusion) — a synchronous hook cannot see the stored row.

### `afterRead` Hooks Must Guard Projection Rows

**Extracted:** 2026-12-15 (guide ch. 10 re-audit at pin `8c0f8106`)  
**Revalidated:** 2026-12-26 against preview release `v0.0.20261221-main-9ab112e2` / source `9ab112e2` (vendor README `node_modules/remix/src/data-table/README.md:319`: "`afterRead` receives the current read shape, which may be partial/projection rows; guard field access accordingly").

#### Problem

`afterRead` runs for every loaded row, including rows projected by
`db.query(table).select('id', 'title')`. The app's `lists.afterRead` and
`offeringConfigs.afterRead` normalized JSONB columns by assigning them
unconditionally (`next.list = toListItems(next.list)`, `next.rules = {}`), so a
projection that omitted the JSON column came back with a fabricated `list: []`
or `rules: {}` key. The vendor README example guards with `if (!('amount' in
value)) return { value }`.

#### Solution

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
- **Every repo `bigint()`/`bigintNullable()` column must be listed in the hook's
  `decodeInt8Fields(...)` call — including newly added soft-delete tombstones.**
  The builder cast types `TableRow` as `number | null`, but pg still returns an
  int8 string at runtime; a missing column typechecks and leaks a string into
  typed rows. `clients.deleted_at` was missed after the 2026-12-25 soft-delete
  migration and fixed in the 2026-12-26 §10 audit.
- Regression: `app/data/schema.test.ts` §"afterRead leaves projected rows
  without the JSON column untouched" (runs inside a rolled-back transaction and
  asserts the projected row has only the selected keys) and §"decodes and
  validates the soft-delete tombstone on clients".

### Narrow Unknown Columns at One Row Adapter

**Extracted:** 2026-09-04  
**Revalidated:** 2026-12-26 against preview release `v0.0.20261221-main-9ab112e2` / source `9ab112e2` (`@remix-run/data-table` 1.1.0).

#### Problem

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

#### Solution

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

#### Related

- `data-table.md` (this index) — the write-side counterpart: `c.json()` serializes once, so do not pre-`JSON.stringify` values
- `database-gotchas` — decoding `db.exec` rows with wire-honest zod schemas, the raw-SQL sibling of this adapter (`references/remix3-data-table/data-table.md`)
- `typescript-gotchas` (`dev-gotchas/references/typescript-gotchas/type-system.md`) — building optional fields under `exactOptionalPropertyTypes`

### When to Use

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

---

## Transactional Audit and One Write Policy per Aggregate

**Extracted:** 2026-11-30
**Context:** Tightening a privileged mutation from post-commit `logAdminAction` to
`logAdminActionStrict(tx, …)`, centralizing a state transition in `app/data`, or fixing
tests that mocked `db.exec` and stopped intercepting after the write moved into
`db.transaction`.

### Problem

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

### Solution

#### 1. Put the policy in `app/data`, keep the transaction in the caller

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

#### 2. Order the audit row against foreign keys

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

#### 3. Passwords are their own write policy

`setUserPassword(tx, { id, passwordHash, now? })` in `app/data/user-credentials.ts` owns the whole password transition: writes the hash, bumps `token_version`, clears `password_reset_token`/`password_reset_expires`, deletes the user's `api_tokens`, and touches `updated_at`. Callers compute the hash outside the transaction and keep their audit/security-event decisions.

The admin combined password + disabled edit composes the policies: `setUserPassword` owns the single bump, then `setUserDisabled(tx, { ..., bumpTokenVersion: false })` applies the state transition. Never write `password_hash` or delete `api_tokens` in a controller.

#### 4. Move test failure injection to the transaction handle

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

#### 5. Leave irreducible best-effort seams annotated

`logAdminAction` remains only where there is no app mutation transaction to join:

- Mastra's thread store uses its own pool (`app/utils/mastra-memory.ts`), so chatlog delete
  and claim cannot share `context.db`'s transaction.
- Support-agent callbacks run after the stream settles; the request transaction is gone.
- Bulk week generation tolerates per-resource insert errors; wrapping the loop in one
  Postgres transaction would abort it after the first caught error.

Add a one-line comment at each remaining call naming the reason. Do not claim fail-closed
atomicity for a write that lives in another pool.

#### 6. Verify the parity matrix

For every writer of the same state (admin toggle, admin edit, lock, unlock, cancel):

- a real transition moves `updated_at`, bumps `token_version` by exactly one, and writes
  exactly one audit row;
- a retry changes none of the three;
- an audit failure rolls the mutation back and surfaces the surface's existing error path
  (JSON 500, frame re-render, or flash/PRG), not a new response shape.

### When to Use

- Converting `logAdminAction(context.db, …)` to `logAdminActionStrict(tx, …)`.
- Adding a conditional state-transition helper (`disabled_at`, status, ownership) that must
  be retry-safe.
- A test mocks `db.exec` but the code moved into `db.transaction`, or you need to prove an
  audit failure rolls a mutation back.
- An audit insert fails with a foreign-key error after the referenced row was deleted.

### Related

- `references/remix3-data-table/data-table.md` — `affectedRows` and write-result shapes.
- `references/remix-controllers/controllers-and-context.md` § "Idempotent row
  actions" — submit the desired state, skip the no-op write/audit/token bump.
- `docs/adr/adr-006-one-write-policy-per-aggregate.md` — the repo-level decision.
