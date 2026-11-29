# ADR-004: Single-node deployment until state is externalized

**Status:** Accepted · **Date:** 2026-11-29

## Context

The app is deployed as one Node (or Bun) process behind an in-process TLS
listener. Several runtime features are deliberately process-local:

| State           | Where it lives                                   | Why it is process-local                    |
| --------------- | ------------------------------------------------ | ------------------------------------------ |
| Sessions        | `tmp/sessions` on local disk (`SESSION_DIR`)     | `createFsSessionStorage`, no shared store  |
| SSE subscribers | `Map` in `app/utils/sse.ts`                      | `broadcast()` only reaches this process    |
| Rate limits     | `Map` in `app/utils/rate-limiter.ts`             | per-process token buckets                  |
| Uploads         | `tmp/uploads` on local disk (`UPLOAD_FILES_DIR`) | filesystem-backed store                    |
| AI runs         | in-process Mastra runtime + Postgres snapshot    | long-lived streams and tool execution      |
| TLS             | `key.pem`/`cert.pem` read by the app             | no reverse proxy in the current deployment |

Running two replicas today would log users in and out at random, deliver SSE
only to a fraction of subscribers, multiply every rate-limit budget, hide
uploads from the other instance, and route AI approvals to a process that does
not own the run. In other words, horizontal scaling is not a capacity decision
yet — it is a correctness bug.

## Decision

Run exactly **one app process** per environment. Scale vertically (CPU, memory,
Postgres pool, statement timeout) before changing the topology. Treat horizontal
scaling as a project with an ordered exit plan, not as a deployment flag.

Operational rules that follow from the decision:

- Do not run `pm2 -i`, `node --cluster`, Bun workers, or a second container
  behind a load balancer.
- Deploy by replacing the process with [graceful drain](../server.ts) (10 s
  connection drain, then `closeIdleConnections()`); a rolling deploy across two
  instances is not supported.
- Point `SESSION_DIR` and `UPLOAD_FILES_DIR` at persistent volumes. The
  container's default `tmp/` is ephemeral: a replacement logs every user out and
  loses filesystem uploads (the database index survives; the bytes do not).
- Keep TLS termination in-process until the proxy migration, and do not add a
  proxy without the trusted-IP change below — `createServerHandler` stamps
  `X-Client-Ip` from the TCP socket and the server sets `trustProxy` only in HMR,
  so behind a proxy every client shares one rate-limit bucket.

## Consequences

**Positive:** one process to reason about, no distributed cache, no queue, no
session replication, the smallest operational surface for the current team, and
exactly the deployment the tests exercise.

**Negative:** no HA, no rolling deploy, no zero-downtime restarts, restart drops
in-flight SSE streams and AI runs (the durable pointers re-surface suspended
approvals, but the stream must reconnect), and memory is bounded by one
process (large uploads, PDFs and LLM streams compete).

## Exit triggers

Revisit this ADR when any of these becomes true:

1. Availability requires surviving the loss of a node (HA), not just a restart.
2. A deploy must not drop live SSE/AI streams (rolling deploy required).
3. Sustained CPU or memory pressure cannot be fixed vertically.
4. More than ~200 concurrent SSE streams per process, or the event loop is
   saturated by PDF/LLM work.
5. A second reader/writer of the same data is needed for a product reason
   (worker, scheduled job, separate admin service).

## Exit plan (in order)

1. **Sessions** → Postgres or Redis store; sessions stop being node-affine.
2. **SSE** → Postgres `LISTEN/NOTIFY` (or Redis pub/sub) so a broadcast reaches
   every process; keep the channel API and `sse.ts` as the seam.
3. **Uploads** → object storage (S3-compatible) with the same `storage_key`
   contract; the filesystem store becomes one backend.
4. **Rate limits** → shared store or an edge limiter; make `attempt()` atomic.
5. **TLS** → Caddy/Traefik terminates TLS; app listens on loopback HTTP.
   Configure `trustProxy` and derive `X-Client-Ip` from the proxy’s verified
   header, not from the socket.
6. **Migrations/seeding** → one deploy job runs `pnpm db:migrate`; app boot
   verifies the journal and refuses to start on drift (no concurrent migrators).
7. **Replicas** → only after 1–6.

The boot log warns when `WEB_CONCURRENCY>1` or `NODE_APP_INSTANCE` is set (the
`multiInstanceWarning()` check in both server entrypoints). Do not silence that
warning to run a second instance; finish the exit plan first.

## Alternatives considered

- **Sticky sessions + local state:** avoids the session move but not SSE
  fan-out, rate limits, uploads or AI run ownership. Rejected as a half-measure.
- **Externalize everything now:** correct long-term, but a large change with no
  current availability requirement. Deferred behind the trigger list.
- **Run Bun and Node side by side:** doubles the runtime surface and does not
  solve shared state. Rejected.
