# newapp

A full-featured Remix 3 web application — no React, built with Remix UI components. Includes an admin dashboard, appointment management, AI chat/agent/workflow features, a client data lab, authentication, and a UI component showcase.

## Tech Stack

- **Framework:** [Remix 3](https://github.com/remix-run/remix), pinned to one `remix-run/previews` release (`remix.tgz` / `ui.tgz` assets — see `package.json` and `docs/remix-pin-history.md`)
- **UI:** Remix UI (not React) — frame-based server-rendered components
- **Database:** PostgreSQL via `pg`
- **AI SDK:** `ai` + `@ai-sdk/openai-compatible` (chat, agent, workflow)
- **Testing:** `remix test` (server / browser / e2e) with Playwright projects (Chromium + Firefox, WebKit opt-in)
- **Language:** TypeScript (Node ≥26.2, pnpm)

## Feature Overview

**Appointment Management** — A weekly calendar grid lets users book appointments against resources (rooms, equipment) within predefined time slots called "offerings." Supports drag-and-drop and resize interactions, quick-booking from templates, and real-time updates via Server-Sent Events so everyone sees changes instantly. A 24-hour cancellation policy applies, with admin bypass available.

**Admin Suite** — A full set of management tools behind the admin role. Admins can CRUD users, resources, offerings (individually or bulk-generated for an entire week from config templates), messages on the public board (with SSE for live updates), appointments (any user, bypassing policies), chat logs, lists, and offering configurations. Essentially everything in the app is manageable from the admin panel.

**AI Features** — Mastra-powered support agent with multi-turn chat, tool use (weather, user lookup), and persisted Mastra memory so you can pick up where you left off.

**In-App Notifications** — A per-user notification inbox that surfaces booking confirmations, reminders, and cancellations inside the app. A bell badge in the main navigation updates live via a per-user Server-Sent Events channel (no page reload), and each user only ever sees their own notifications. Notifications track read-state and link through to the related appointment.

**Command Palette** — `Ctrl/Cmd+K` (or the search button in the header) opens a lazily loaded, role-filtered quick-navigation dialog. The dialog module downloads only on first intent, supports arrow-key navigation and filtering, and restores focus when closed.

**Lists** — User-created JSON-based lists with items, persisted on the server and accessible through REST-like CRUD endpoints. A flexible data store for simple structured content.

**Client Lab** — A frame-based CRUD demo and data grid that showcases Remix's frames architecture. Supports inline editing, sorting, filtering, and pagination — a reference implementation for building data-heavy UIs. The edit panel shares one browser/server form schema (`form.Context` + `fd.parseSafe`) and morphs the edited row's ID into the panel badge through a per-row View Transition type.

**UI Gallery** — A development-only living style guide at `/ui` that auto-discovers `*.demo.tsx` (or `.demo.ts` for non-JSX components) files under `app/ui`, server-renders them through the real document shell, theme, asset server, and client-entry runtime, and returns 404 outside development/test. Add a demo by dropping a component-default-export file next to the UI it documents.

**Design system** — [DESIGN.md](./DESIGN.md) is the contributor guide for the theme tokens, typography, spacing, component patterns and accessibility rules. The `/ui` gallery is its executable showcase; `npm run lint` enforces the token contract and [app/ui/theme/contrast.test.ts](./app/ui/theme/contrast.test.ts) guards the WCAG ratios.

**Authentication** — Register, log in, and log out backed by cookie-based sessions. Rate-limited to prevent abuse. Two roles — customer and admin — control access to different parts of the application.

All of this is wired together by a middleware pipeline that handles session management, authentication, CSRF protection, database context, and rendering. The app uses PostgreSQL for persistence, with automatic migration and seeding on first startup so you can be up and running with demo data in seconds.

## Architecture

```
app/routes.ts    → typed route contract (get/post/put/del/form/resources): the one place a URL is declared
app/router.ts    → createNewappRouter(): the composition root; maps each route tree to its controller
app/actions/     → route controllers, one directory per route map; browser source under <route>/public/
app/middleware/  → the request pipeline, ordered in app/middleware/root.ts
app/ui/          → shared document shell, layouts, page components, theme tokens, css() mixins
app/assets/      → always-loaded browser runtime (entry.tsx) and the frame/client primitives
app/assets.ts    → asset server configuration (remix/assets)
app/data/        → data access layer: schema, seed, one module per aggregate (queries only)
app/utils/       → shared helpers (ids, query params, flash, SSE, grid state, …)
app/types/       → AppContext, derived from the middleware chain
db/migrations/   → journalled SQL migrations (checksummed — never edit an applied one)
test/            → global test setup and shared harness helpers
```

**[`AGENTS.md`](./AGENTS.md) is the maintained source of truth** for conventions, invariants, commands, and pinned vendor behaviour. This section only maps the code; it deliberately does not restate those rules, so it cannot drift from them.

### Request Lifecycle

1. **`routes.ts`** — Declares typed route contracts using `get()`, `post()`, `put()`, `del()`, `form()`, `resources()`.
2. **`router.ts`** — Creates a `Router` with a middleware stack (logging, security, session, CSRF, database, auth, render) and maps route trees to controller modules.
3. **`app/actions/*`** — Controllers handle requests, access context, and return Remix UI trees.
4. **Conventional `render()` middleware** (`remix/middleware/render`, wired in `app/middleware/root.ts`) — Renders Remix UI nodes into HTML streams, resolving client entries and frame content.

The route trees are `assets`, `home`, `health`, `api` (token JSON), `apiLists`, `lists`, `auth`, `settings`, `notifications`, `chat`, `appointment(+types)`, `appointmentsNew`, `admin` (dashboard, clients, chatlog, messages, lists, users, uploads, uploadnew, webhook-requests, fragments, agent-events, support-agent), `verwaltung` (offerings, appointments, resources, offering-configs, report1, pdf, users-pdf, users-export) and the development-only `ui` gallery. `legal` and `system` export the public legal pages and the machine endpoints that `router.ts` mounts directly.

`remix doctor` expects a `controller.tsx` entry point for every route map at the path derived from its key path (`routes.admin.users` → `app/actions/admin/users/controller.tsx`); `app/actions/admin/controller.tsx` re-exports the admin tree's controllers.

> **Route-contract invariant:** the frame runtime commits an intercepted form's action path as the frame's `src`, so every mutation route needs a same-path GET twin (a `*Resolve` route, or a natural `show`) — otherwise a reload 404s. [`app/route-contract.test.ts`](./app/route-contract.test.ts) enforces this against an exemption table that documents each transport (native form, clientEntry fetch, machine endpoint), and [`app/layering.test.ts`](./app/layering.test.ts) enforces the dependency direction — notably that `app/data` is a leaf and `app/ui` may only reach action code through `public/`.

### Admin Page / Form Base

Admin pages and forms are built on one shared, SSR-first contract to avoid drift:

- **Transport** — pages render through the shared frame runtime (`app/assets/entry.tsx`) via `renderAdminPage` (`createSidebarLayout`), and navigate/mutate with `data-rmx-target={frames.adminContent}`.
- **Controlled submission** — mutations validate server-side with `parseSafe`. On failure the controller re-renders the frame fragment at **status 400** (or 409/429 where the caller knows better) with `fieldErrors` + preserved values, so the swapped-in content carries the inline errors. On success it redirects (**PRG**). See `app/ui/admin-grid-error.tsx` (`renderGridFormError`).
- **Row actions are server-rendered forms or links** — `RestfulForm` (POST/PUT/DELETE) carried by `data-rmx-target`; no client-side mutation `fetch`, no `frame.reload()`.
- **clientEntry is an input affordance only** — confirm/context menus submit an existing server form (`form.requestSubmit()`); it never mutates data directly.
- **Grid-state round-trip** — `_offset/_sort/_order/_filter` preserved on every mutation/navigation via `GridStateHiddenInputs` + `mixins/admin-urls.ts`.
- **Flash** — PRG errors for field-less actions (e.g. toggle) use `session.flash`, surfaced by the admin sidebar shell (`createSidebarLayout`).

The reference implementation is `app/actions/admin/users/controller.tsx` + `app/ui/admin-users-page.tsx`.

## Directory Structure

The map in [§ Architecture](#architecture) is the maintained tree; this section only records the placement rules that do not fit in a tree.

- **Controllers follow the route key.** `routes.admin.users` → `app/actions/admin/users/controller.tsx`. A nested map is registered separately in `router.ts`, and a flat group's `controller.tsx` may re-export a colocated top-level controller.
- **Browser source is colocated.** A page's client modules live under `app/actions/<route>/public/` (or `app/assets/` for shell-wide runtime); `remix.json` → `assets.allowFiles` permits exactly those paths plus `app/ui/`, `app/utils/` and `app/routes.ts`.
- **`app/ui/` is the view layer.** The document shell (`document.tsx`), layouts (`sidebar-layout.tsx`, `admin-layout.tsx`, `verwaltung-layout.tsx`), page components — **including those only one route imports** — theme tokens (`theme/`), `css()` mixins (`mixins/`) and the overlay/toast shell. Route directories hold controllers, not pages; `app/actions/client/` is the Client Lab showcase and keeps its own `*-page.tsx` modules. [`app/page-placement.test.ts`](./app/page-placement.test.ts) enforces the rule.
- **Cross-action imports need a documented seam.** An action is a feature, not a public API: a controller reaches another action's code only through `app/actions/mastra/`, `agent-events/intents.ts`, `chat/run-store.ts`, `lists/list-input.ts`, or as a thin re-export of the route map. [`app/layering.test.ts`](./app/layering.test.ts) carries the seam table.
- **Tests sit next to the code they cover.** `*.test.ts` is the server suite, `*.test.browser.tsx` drives components/frames through `render()`/`run()`, `*.test.e2e.ts` covers the real browser boundaries listed in [`docs/e2e-boundary-inventory.md`](./docs/e2e-boundary-inventory.md).
- **Entry points at the repo root.** `server.ts` (Node) and `server.bun.ts` (Bun) share `app/utils/server-handler.ts`; `hmr.ts` (Node) and `hmr.bun.ts` (Bun) are the dev HMR proxies.

## Commands

```sh
npm i
npm run start
npm test
npm run typecheck
```

| Command               | Description                                     |
| --------------------- | ----------------------------------------------- |
| `npm run dev`         | Start dev server with file watching             |
| `npm run hmr`         | Start Node dev HMR proxy on port 44100          |
| `npm run hmr:bun`     | Start Bun dev HMR proxy on port 44100           |
| `npm run start`       | Start production server on port 44100           |
| `npm run test`        | Run Playwright E2E and server integration tests |
| `npm run typecheck`   | Type-check the project (`tsc --noEmit`)         |
| `npm run lint`        | Lint with oxlint                                |
| `npm run format`      | Check formatting with oxfmt                     |
| `npm run format:fix`  | Auto-format with oxfmt                          |
| `npm run db:status`   | Show applied / pending migrations               |
| `npm run db:migrate`  | Apply pending migrations                        |
| `npm run db:rollback` | Revert the newest migration                     |
| `npm run db:reset`    | Recreate the DB (requires `-- --force`)         |
| `npm run db:seed`     | Apply migrations and run the app seed           |

The development-only UI gallery is at `http://localhost:44100/ui` when
`NODE_ENV` is `development` or `test`. It auto-discovers `*.demo.tsx` (or
`.demo.ts`) files under `app/ui`, renders them through the real document shell
and asset server, and returns 404 outside development/test. Drop a new demo next
to the UI it documents; metadata comes from the leading JSDoc (`@name`,
`@description`, `@order`, `@layout center`), as in
`app/ui/theme/button.demo.tsx`.

## Database Setup

The app requires a PostgreSQL database. On startup, it automatically creates all required tables and seeds demo data if the database is empty.

### 1. Create a Database

Create a fresh PostgreSQL database:

```sh
createdb newapp
```

Or via `psql`:

```sql
CREATE DATABASE newapp;
```

### 2. Configure the Connection String

Set `DATABASE_URL` in your `.env` file (see [Environment](#environment) below for other variables):

```
DATABASE_URL="postgresql://user:password@localhost:5432/newapp"
```

Adjust the username, password, host, and port to match your PostgreSQL setup.

### 3. Migrations and Schema Bootstrap

When the server starts, [`initializeAppDatabase()`](app/db.ts) applies pending SQL migrations from [`db/migrations`](db/migrations) through the `remix/data-table` runner and then seeds default data. The baseline migration is idempotent, so an existing database adopts the migration journal on its first boot without manual bookkeeping.

Use the migration commands to inspect or change the schema deliberately:

```sh
npm run db:status    # applied / pending / drifted / missing
npm run db:migrate   # apply pending migrations
npm run db:rollback  # revert the newest migration
npm run db:reset -- --force  # recreate the database (destructive)
npm run db:seed      # apply pending migrations and seed
```

Never edit an applied migration: the runner checksums `up.sql` and fails the next boot on drift. Add a new migration directory instead. See [`db/migrations/README.md`](db/migrations/README.md) and the tables in the baseline at [`db/migrations/20261101000000_baseline/up.sql`](db/migrations/20261101000000_baseline/up.sql).

The schema enables the `pg_trgm`, `btree_gist`, and `pgcrypto` PostgreSQL extensions.

### 4. Auto-Seed Demo Data

After migrations, [`seed()`](app/data/seed.ts) checks whether the `users` table is empty. If it is (fresh database), it inserts the following demo data:

- **2 users** — admin and customer accounts (see credentials below)
- **3 messages** — welcome posts on the public message board
- **200 clients** — demo records for the Client Data Lab
- **2 resources** — `resource1` and `resource2`
- **Offering configs** — scheduling rules per resource (JSONB)
- **5 offerings** — Mon–Fri 8:00–18:00 time slots for the current week

**Seed runs only once.** If the database already contains users, seeding is skipped and existing data is preserved.

### Demo Accounts

| Role     | Email            | Password    |
| -------- | ---------------- | ----------- |
| Admin    | admin@newapp.com | admin123    |
| Customer | user@newapp.com  | password123 |

## Environment

Copy `.env.example` to `.env` and configure:

- `DATABASE_URL` — PostgreSQL connection string (see [Database Setup](#database-setup))
- `AI_API_KEY` / `AI_BASE_URL` — OpenAI-compatible AI provider
- `SESSION_SECRET` — Session encryption secret
- `SESSION_SECRET_PREVIOUS` — optional comma-separated retired session secrets that still verify old cookies during a rotation (they never sign new cookies)
- `PORT` — Server port (default: 44100)
- `SIMULATE_LATENCY` — set to `1` in development to delay frame requests and exercise pending/retry UI

## Testing

Tests use the `remix` test runner and Playwright. The server and browser legs run in-process against an ephemeral Postgres database created by `test/setup.ts`; e2e drives a real server with Playwright.

```sh
npm test                    # Full suite: server + browser + e2e (Chromium + Firefox)
npm run test:parallel       # Full suite with Chromium/Firefox e2e in parallel
npm run test:quick          # typecheck + server + browser; skips e2e
npm run test:e2e:parallel   # e2e on Chromium and Firefox in parallel
npm run test:e2e:chromium   # e2e on Chromium only
npm run test:e2e:firefox    # e2e on Firefox only
npm run test:server -- app/actions/lists/controller.test.ts
npm run test:e2e:chromium -- app/actions/lists/lists-client-edit.test.e2e.ts
```

`test:e2e:parallel` starts Chromium and Firefox as separate runner processes. Each
process gets its own ephemeral test database, which keeps the two projects from
interfering while cutting e2e wall time roughly in half. A full parallel e2e run on
2026-11-24 passed 161/161 tests per browser in ~592s wall time (Chromium ~490s,
Firefox ~590s) versus ~1033s for the serial two-project run. Keep concurrency at 2
within each e2e process; raising it in one shared-database run makes timing-sensitive
tests flaky. Use a single browser and targeted file paths while iterating, then run
`test:parallel` or the full suite before pushing.

The three legs cover different boundaries (see [`docs/e2e-boundary-inventory.md`](./docs/e2e-boundary-inventory.md)):

- **Server:** controllers, data modules, middleware, and the architecture fitness tests (`app/route-contract.test.ts`, `app/layering.test.ts`, `app/router.test.ts`, `app/html-conformance.test.ts`).
- **Browser (`*.test.browser.tsx`):** component/frame behaviour through `render()`/`run()` — focus, keyboard, geometry, hydration, frame reloads.
- **E2E (`*.test.e2e.ts`):** only what a browser fixture cannot reproduce — real HTTP/SSR, frame navigation and history, persistence bytes, CSP/SSE, viewport, and real pointer/keyboard modality. Chromium + Firefox by default; WebKit via `npm run test:webkit`.
