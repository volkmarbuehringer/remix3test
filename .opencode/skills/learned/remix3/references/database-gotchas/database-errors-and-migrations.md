# Database Errors and Migrations

**Consolidated:** 2026-12-17 from `database-errors.md`, `migrations.md`.

**Source:** `remix-database-errors`

Use this skill when handling PostgreSQL errors in Remix controllers, especially:

- Catching constraint violations in destroy/update/create actions
- Converting JSON error responses to page re-renders with `formError`
- Logging server-side errors for debugging

## The Problem: DataTableDatabaseError Wrapping

`@remix-run/data-table`'s `Database` layer (`#executeOperation` in `@remix-run/data-table/src/lib/database.ts`) wraps native `pg` errors in a `DataTableDatabaseError`. The original PostgreSQL error details (including the error `code`) are nested in the `.cause` property:

```typescript
try {
  await db.deleteMany(resources, { where: { id } })
} catch (error: unknown) {
  // error.name = 'DataTableDatabaseError'
  // error.code = 'DATA_TABLE_DATABASE_ERROR'    ← data-table wrapper
  // error.cause.code = '23001'                   ← actual PG error
}
```

## Shared Utility: `app/utils/db-errors.ts`

The repo's `app/utils/db-errors.ts` already implements cause-chain unwrapping and the predicate helpers. Use them directly:

- `isConstraintViolation(error)` — matches PG `23001` (`RESTRICT_VIOLATION`) and `23503` (`FOREIGN_KEY_VIOLATION`), walking the `.cause` chain.
- `isUniqueViolation(error)` — matches `23505`.
- `isExclusionConstraintError(error)` — matches `23P01`, the `no_overlapping_seats` / `no_overlapping_offerings` constraints, or a `conflicts with key` message.

**PostgreSQL error codes to remember:**

- `23001` — `RESTRICT_VIOLATION` (ON DELETE RESTRICT is in use)
- `23503` — `FOREIGN_KEY_VIOLATION` (generic FK constraint)
- `23505` — `UNIQUE_VIOLATION`
- `23P01` — `EXCLUSION_VIOLATION`

Always check BOTH `23001` and `23503`. `ON DELETE RESTRICT` produces `23001`, not `23503`. When using a data-table adapter that wraps errors, unwrap the cause chain to find the original PostgreSQL error (the helpers do this for you).

> _Consolidated from: remix-data-table-adapter-error-unwrapping_

### DataTableDatabaseError: Additional API differences

When using `Database.exec()` from `remix/data-table` (via `createPostgresDatabase`), the `DataManipulationResult` returned differs from raw `PoolQueryResult`:

- **`result.rows` is nullable** — always use `result.rows ?? []`
- **`result.affectedRows`** replaces `PoolQueryResult.rowCount` — use `result.affectedRows ?? 0`
- **No `.rowCount`** — use `.affectedRows` instead
- **TypeScript strict casting**: cast `Record<string, unknown>[]` through `unknown`: `(result.rows ?? []) as unknown as MyType[]`

## Structured Logging

Use structured logging instead of raw `console.error(error)`:

```typescript
// WRONG — dumps stack traces and raw error objects
console.error(error)

// RIGHT — provides context without stack noise
console.error('Constraint violation during resource deletion', {
  code: (error as { code?: string }).code,
  resourceId: id,
})
```

Use action-specific messages: "creation", "update", "deletion" to identify where the error occurred.

## Render on Error Instead of JSON

Convert JSON error responses to page re-renders with `formError`:

```typescript
async destroy(context) {
  let formData = context.formData
  let id = Number(context.params.id)

  // ... validation ...

  try {
    await db.deleteMany(resources, { where: { id } })
  } catch (error: unknown) {
    if (isConstraintViolation(error)) {
      console.error('Constraint violation during resource deletion', {
        code: (error as { code?: string }).code,
        resourceId: id,
      })
      let gridValues = gridStateFromFormData(formData)
      let data = await loadPageData(context, {
        formError: 'Ressource wird noch verwendet und kann nicht gelöscht werden',
        ...gridStateOverrides(gridValues),
      })
      return renderPage(context, data, { status: 400 })
    }
    throw error  // Unexpected errors still propagate
  }

  // ... success: redirect ...
}
```

The page component needs a `formError` prop and a banner in the grid section — see the admin grid pages (e.g. `app/ui/admin-lists-page.tsx`) for the `formError` banner pattern.

---

## PostgreSQL BIGINT Returned as String via Raw SQL

PostgreSQL's `BIGINT`/`int8` columns are returned as **strings** by the Node.js `pg` driver in raw SQL query results. This breaks `new Date()`, strict equality (`===`), and arithmetic.

Always wrap `BIGINT` values with `Number()` when consuming from raw SQL results:

```typescript
// ❌ BUG: string epoch → "Invalid Date"
new Date(row.day).toLocaleDateString('de-DE')

// ✅ FIX: Number() coerces string → number
new Date(Number(row.day)).toLocaleDateString('de-DE')
```

**When to use:** Consuming `BIGINT`/`int8` columns via raw SQL in Node.js (`pool.query`, `db.exec`), especially epoch-ms timestamps. (Also see `postgres-gotchas` Part 4.)

---

## Epoch-ms Granularity Comparison: UTC Midnight vs Wall-Clock

When you store dates as **UTC-midnight epoch ms** (`Date.UTC(2026, 5, 11)`) and filter with `stored_date >= Date.now()`, **today's entries are silently excluded** at any time past midnight UTC.

`Date.now()` returns wall-clock time (e.g., noon = `1768046400000`), which is always > midnight for the same day (`1768003200000`). The comparison `midnight >= noon` is `false` — no error, no exception, just missing data.

**Fix:** Compare against today's UTC midnight instead:

```typescript
let now = new Date()
let todayUtcMidnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
query += ` AND a.date >= $${paramIndex}`
params.push(todayUtcMidnight)
```

For the **expired/past** filter, same principle — use `< todayUtcMidnight`:

```typescript
if (status === 'pending' || !status) {
  query += ` AND a.date >= $${paramIndex}`
  params.push(todayUtcMidnight) // includes today and future
} else if (status === 'expired') {
  query += ` AND a.date < $${paramIndex}`
  params.push(todayUtcMidnight) // excludes today (yesterday and older only)
}
```

**When to use:** Database columns storing epoch-ms dates at UTC day boundaries (BIGINT), SQL `WHERE` clauses filtering by "future"/"past", or comparing timestamps at different granularities.

---

## Database Migrations: Runner, Drift, DDL & Catalog Races

**Source:** consolidated from `ddl-migration-dedicated-client` and `data-table-migration-drift-recovery`.
**Extracted:** 2026-07-17 … 2026-08-18
**Revalidated:** 2026-12-15 against preview release `v0.0.20261215-main-8c0f8106` / source `8c0f8106` (`@remix-run/data-table` 1.1.0; runner anchors unchanged at `runner.ts:105`/`:110`/`:116-126`, `database.ts:475`).
**Context:** DDL/migrations in a `remix/data-table` app: the runner's journal/checksums, startup drift/orphan errors, data-repair/backfill migrations and their transactional test, boot and test-time DDL races, and the config-backed pool tradeoff.

### Current app state (2026-11)

newapp runs SQL-file migrations from `db/migrations/` through the `remix/data-table` runner:

- `app/db.ts` builds a caller-owned `pg.Pool`, attaches an `'error'` listener, then calls `db.migrate(await loadMigrations('../db/migrations'), { journalTable: 'app_migrations' })` and `seed(db)`. `remix.json` records the same journal under `db.migrations.journalTable`.
- `db/migrations/20261101000000_baseline/up.sql` is the full, idempotent schema. An existing database runs it once and the journal records it; fresh databases create everything from it.
- The runner holds a Postgres advisory lock for the whole run (`withMigrationLock`), so parallel test workers and concurrent cold boots serialize instead of racing `pg_extension_name_index`; no retry wrapper is needed.
- Applied migrations are immutable: the runner checksums `up.sql` and fails the next boot on drift or a missing journal entry (below).
- `test/setup.ts` creates a fresh test database, drops `public` through a throwaway pool, then calls `initializeAppDatabase()`; every run therefore exercises the same migrations as production.
- Migrations inherit the pool `statement_timeout: 30000`; `db.exec(sql, [])` cannot run multi-statement DDL (parameterized extended protocol rejects it), while the runner's `executeScript` uses the simple-query path (`database.ts:475`).

The retired `db/schema.sql` bootstrap (2026-08 – 2026-10) and the dedicated-`pg.Client` migration path are **not** needed here; do not reintroduce either as a recovery or bootstrap path.

### Checksum drift and orphaned journal entries

The runner journals each applied migration and checksums its SQL. Two startup failures are possible:

1. **Drift** — editing an applied migration's `up.sql` throws `Migration checksum drift detected for "<id>" (journal=<old>, current=<new>)` at `node_modules/.pnpm/@remix-run+data-table@*/node_modules/@remix-run/data-table/src/lib/migrations/runner.ts` (`:116-126`).
2. **Orphaned journal entry (worse)** — deleting the migration file does NOT fix #1: the runner throws `Applied migration "<id>_<name>" is missing from current migrations` (`runner.ts:110`) because the `data_table_migrations` row has no matching file. Forward runs hard-error on orphans; only `down` runs ignore them (`runner.ts:105`).

The vendor `remix` skill already says drift is detected (`node_modules/remix/src/data-table/README.md`) and that migrations must be immutable artifacts; this reference covers what to do when it happens.

### Recovery paths

Pick by context, preferred first:

1. **Revert the edit** — restore the original `up.sql` so the checksum matches the journal. Cleanest when accidental.
2. **Roll back via the CLI** — `remix db rollback` walks the journal and reverts applied migrations newest-first. Bounds: `--step <count>` (default `1`) or `--to <id>` (revert back *through* that migration, inclusive; accepts a bare id or the `id_name` directory form). `--dry-run` reports what would be reverted. This is the supported replacement for "clear the journal" surgery and for undocumented `down` runs — orphaned journal entries are ignored on down runs (`runner.ts:105`), so rollback stays possible even when a migration file is missing. An empty `--to ""` throws `Unknown migration target: ""` (`runner.ts:77`); it is **not** a "revert everything" hatch.
3. **Clear the journal (last resort)** — one-time DB surgery: `DELETE FROM data_table_migrations;` (or drop the table). Lets `db.migrate()` start clean; the schema already exists so nothing re-runs. Only when the CLI is unavailable.

**Current app state:** the runner uses `app_migrations` and the idempotent baseline above, so paths 1–3 apply. Keep every applied migration immutable; do not reintroduce `db/schema.sql`.

### Adoption: re-introducing the runner over a legacy journal

A database may still carry a `data_table_migrations` row from the pre-2026-08 runner whose file no longer exists, so a forward `db.migrate()` fails immediately with `Applied migration "<id>_<name>" is missing from current migrations` before it can apply anything.

Do not delete the legacy journal row or edit its table. Isolate the new runner in a fresh journal table and make the first migration idempotent:

1. `remix.json`:
   ```json
   "db": {
     "adapter": { "type": "postgres", "connectionString": { "env": "DATABASE_URL" } },
     "migrations": { "directory": "./db/migrations", "journalTable": "app_migrations" }
   }
   ```
2. `app/db.ts` must pass the same journal name:
   ```ts
   export const migrationsJournalTable = 'app_migrations'
   await db.migrate(await loadMigrations(migrationsDirectory), {
     journalTable: migrationsJournalTable,
   })
   ```
3. Make the baseline `up.sql` the full current schema with `CREATE ... IF NOT EXISTS` (no `down.sql`; intentionally irreversible). An existing database runs it as a no-op and the new journal records it; a fresh database builds everything from it.
4. Keep `data_table_migrations` untouched. The new runner never reads it, so its orphaned rows cannot abort a forward run and an older app version can still read its own history during a rolling deploy.
5. Test the adoption, not just the happy path: create a real `data_table_migrations` table with an orphan row, call `initializeAppDatabase()`, and assert it resolves with `app_migrations` fully applied.
6. Test config parity: `loadConfig()` must report the same `journalTable` and `migrations.directory` used by `app/db.ts`; a mismatch makes `npm run db:status` report a different state than boot.

The Postgres driver's `withMigrationLock` serializes concurrent boots. The app pool's `statement_timeout: 30000` also applies to boot migrations; run heavy changes with `npm run db:migrate` out of band (the CLI connection has no statement timeout).

### Data-repair/backfill migrations

A migration that rewrites existing rows (a backfill, a normalization, or a repair after a bad write path) is a data migration. The runner wraps each file in a transaction, a failure aborts boot, and a migration that failed (or whose process died before journaling) is retried on the next boot — so the SQL must be idempotent and must not let one bad row stop the app from starting.

**Prefer read-time tolerance first.** Guard the readers (`CASE WHEN jsonb_typeof(col) = 'array' ...`, `afterRead` nested unwrap) so a missed row degrades to empty instead of 500ing. Repair at leisure; the two are independent. See `../remix3-data-table/data-table.md` for the JSONB case.

**Shape** (`db/migrations/20261119120000_unwrap_double_encoded_json/up.sql`):

```sql
-- One DO block per table; guard by stored type and by the expected shape.
DO $$
DECLARE
  target record;
BEGIN
  FOR target IN
    SELECT id, list FROM lists
    WHERE jsonb_typeof(list) = 'string'
      AND left(btrim(list #>> '{}'), 1) = '['
  LOOP
    BEGIN
      UPDATE lists SET list = (target.list #>> '{}')::jsonb WHERE id = target.id;
    EXCEPTION WHEN others THEN
      RAISE WARNING 'lists.id=% keeps its JSONB string value: % (%)',
        target.id, SQLERRM, SQLSTATE;
    END;
  END LOOP;
END $$;
```

- **Type guard** (`jsonb_typeof(col) = 'string'`) makes a second run a no-op.
- **Text-prefix guard** (`left(btrim(...), 1) = '['`) keeps the `::jsonb` cast away from unrelated strings.
- **Per-row `EXCEPTION`** turns a corrupt third-party row into a warning. Without it, one unparseable row aborts every subsequent boot.
- **Do not touch `created_at`/`updated_at`.** A repair is not an edit; bumping `updated_at` reorders `updated_at`-sorted lists/grids.
- **`down.sql` is a no-op** (`SELECT 1;` + comment). Re-encoding restores the bug; roll back the code, not the data.
- **Cost:** two scans and one `UPDATE` per repaired row, under the boot `statement_timeout: 30000`. Run `npm run db:migrate` out of band for a large table (the CLI connection has no timeout). Record that cost in `docs/remix-pin-history.md`, not in the migration — an applied `up.sql` must never be edited (checksum drift).

#### Testing an applied data migration

A fresh test database has no rows to repair, so the migration's SQL is otherwise unexercised. Run the real `up.sql` body against seeded rows and **roll the transaction back**:

```ts
let upSql = fs.readFileSync(path.join(MIGRATIONS_DIR, '<id>/up.sql'), 'utf8')
class Rollback extends Error {}

try {
  await db.transaction(async (tx) => {
    await tx.exec(`INSERT INTO lists (...) VALUES (...)`, [...])
    await tx.executeScript(upSql)
    // assert: repaired value + unchanged timestamps, skipped text, untouched payload
    await tx.executeScript(upSql) // idempotency
    throw new Rollback()
  })
} catch (error) {
  if (!(error instanceof Rollback)) throw error
}
```

`tx` is a full `Database` bound to the transaction token (`database.ts:979-1005`), so `tx.executeScript` runs on the transaction's connection via the simple-query path — multi-statement files and `DO $$` blocks work. `tx.exec` is the extended protocol; use it for single parameterized statements.

Roll back rather than commit: the scan touches **every** matching row, including rows another test worker owns, and committing leaks fixtures. The private sentinel keeps real assertion failures visible (only `Rollback` is swallowed). `app/db-migrations.test.ts` is the reference test.

### Diagnosing an intermittent catalog duplicate-key in tests

`initializeAppDatabase()` / Mastra `PostgresStoreVNext` runs DDL on the shared local test DB. When several test files each init the store concurrently (default parallel workers), their `CREATE TABLE/EXTENSION` can collide on the Postgres **catalog**, surfacing as an intermittent `duplicate key value violates unique constraint "pg_class_relname_nsp_index"` (or the sibling `pg_extension_name_index`). The failing test **varies between runs** — it is whichever worker happened to race, not a logic bug in the code under test.

**Mastra's shared schema is pre-initialized once.** `test/setup.ts`'s `initializeMastraStorage()` builds a throwaway `PostgresStoreVNext` with the same config as `app/actions/mastra/storage.ts` (id `mastra`, public schema) and calls `init()` before any worker forks. Workers' lazy auto-init then finds the tables and performs no catalog DDL, so `ensureChatThread`'s real-memory recall no longer intermittently fails with a `pg_class_relname_nsp_index` error instead of `/No thread found/`. A new Mastra-backed test file needs no extra setup; only a storage with a *different* schema/config would need its own pre-init.

**Confirm it's an infra race, not a regression:**

1. Run the failing test file **alone** — it should pass deterministically.
2. Run the **full suite** (`npm test`) — green (the same race may surface in a *different* file, so the single-file pass is the strong signal).
3. For a fully deterministic run, pass `--concurrency 1` to `remix test` to serialize DDL init — slower, but avoids the race when a new storage still performs its own DDL.

### Config-backed pool tradeoff: no `'error'` listener

Config-backed construction makes the driver own the pool internally (`this.#client = new pg.Pool(config)`), so `wipe()`/`reset()`/`close()` work — but the driver attaches **no** `pool.on('error')` listener and exposes no accessor (the postgres driver keeps `#client` private). Consequences:

- Server-side terminations of idle connections (Postgres restart, RDS failover, `pg_terminate_backend`) escape as an uncaught `'error'` and can crash the process. newapp sidesteps this by building the pool itself and attaching a listener.
- Passing your own `pg.Pool` to `createPostgresDatabase(pool)` re-enables the listener but disables `wipe()`/`reset()` (`#configOrThrow` throws "requires config-based construction"), which is why `test/setup.ts` resets the schema through a throwaway pool instead.
- The vendor CLI path (`createConfiguredDatabase` in `@remix-run/cli` `src/lib/commands/db.ts`) is config-backed too and has the same behavior — vendor-consistent, not a newapp regression.

### Gotchas (verified against vendor source)

- **`db.exec(sql, [])` cannot run multi-statement DDL.** It routes through the parameterized extended protocol, which rejects multi-statement scripts. Use `db.executeScript(sql)` (`database.ts:475`) — the simple-query path migrations use.
- **A dry run and a rollback can disagree about an orphan** — down runs skip orphaned journal rows, forward runs abort on them. Prefer fixing the file or adopting a new journal over toggling between the two.

### When to Use

- App startup fails with `Migration checksum drift detected` or `Applied migration ... is missing from current migrations`.
- You need to edit or delete a previously-applied `data-table` migration, or revert applied migrations on a runner-based app.
- A data migration must backfill or repair existing rows, or its applied `up.sql` needs a test (a fresh test database has no rows for it).
- You are re-adopting the runner on a database that still has a legacy `data_table_migrations` journal.
- A test fails only with multiple files in parallel, with a `pg_class_…` / `pg_extension…` duplicate-key catalog error, and passes in isolation. For Mastra memory tests (`ensureChatThread`'s first `recall`), check that `test/setup.ts` still calls `initializeMastraStorage()`.
- An unhandled pool `'error'` crash surfaces under config-backed construction (fix: caller-owned pool with a listener, or a driver `onPoolError` option).
- Changing `db/migrations` baseline/migration DDL, `initializeAppDatabase()`, or test database reset behavior.
