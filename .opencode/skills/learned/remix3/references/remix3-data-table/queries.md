# Data-Table Queries and Raw SQL

Consolidated from: `query-patterns.md`, `raw-sql-sort-filter.md`, `sql-array-and-json-values.md`, `raw-sql-wire-honest-rows.md`. Each section keeps the original app seams and traps; vendor API detail stays in the installed guides and package READMEs.

## Data-Table Query Patterns (IN lists, sorting, counts)

**Source:** consolidated from `remix3-data-table-array-in-clause`, `remix3-data-table-dynamic-sort-order-by`, `remix3-data-table-count-with-typed-where`  
**Extracted:** 2026-07-13 … 2026-08-26  
**Context:** Typed `db.findMany`/`db.count`/`paginate` patterns used by admin grids. For raw SQL see `queries.md`; for row adapters see `writes-and-rows.md`.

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

**Input order is not preserved** — rows come back in table order. If exact input order matters, use `db.exec` with `array_position($1::integer[], id)` (see `queries.md`); no app route currently needs this.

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

**Revalidated:** 2026-12-15 against preview release `v0.0.20261215-main-8c0f8106` / source `8c0f8106`.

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
**Revalidated:** 2026-12-15 against preview release `v0.0.20261215-main-8c0f8106` / source `8c0f8106` (`compileOrderByDirection` still at `src/lib/sql-helpers.ts:37`) — direction compilation is vendor-covered by `compileOrderByDirection()` (`remix/data-table/sql-helpers`, added upstream in #11838; #12276 added the shared clause compilers `compilePredicate()`/`compileFromClause()`/`compileWhereClause()`/`compileHavingClause()`/`compileGroupByClause()`/`compileOrderByClause()`/`compileLimitOffsetClause()`/`compileReturningClause()` for custom adapters — the app's raw-SQL grids still need only the direction helper).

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

**Arrays are not values in the `sql` tag (`#12332`, 3.3.0+):** an interpolated array expands into `(?, ?)` and an empty array throws. Use `` in ${ids} `` for an IN list, or wrap a whole array parameter in `rawSql('?', [ids])` for `= ANY(...)`. See `queries.md`.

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
- `queries.md` (this index) — the typed `db.findMany({ orderBy })` TS2322 counterpart (same whitelist discipline)
- `queries.md` (this index) — `inList` / `= ANY($1)` multi-ID filter
- `queries.md` (this index) — 3.3.0 array interpolation (`in ${ids}`, `rawSql('?', [ids])`) and `c.json()` write serialization
- `database-gotchas` — decoding `db.exec` rows with wire-honest zod schemas (`references/remix3-data-table/queries.md`)
- `typescript-gotchas` (`dev-gotchas/references/typescript-gotchas/type-system.md`) — the general `exactOptionalPropertyTypes` widening pattern

## SQL Array Interpolation and JSON Column Values

**Extracted:** 2026-11-19  
**Revalidated:** 2026-12-15 against preview release `v0.0.20261215-main-8c0f8106` / source `8c0f8106` (the same #12332/#12335/#12337 rules shipped in `remix` 3.3.0).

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

- `queries.md` (this index) — composing `WHERE`/`ORDER BY` fragments with `rawSql`
- `writes-and-rows.md` (this index) — narrowing the `unknown` json column on reads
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
- The Mastra tool boundary: `db.exec(...).map((r: any) => ...)` — decode wire rows first, then map to the tool's output shape (int8 fields decode with the shared `int8` schema; see `postgres-gotchas`)
