---
name: production-engineering
description: Production-readiness checklist for CHAMS — database/query performance, connection pools, pagination, memory/CPU limits, background jobs, caching/Redis decisions, on-prem deployment, observability, backups, load testing, BIS/Oracle extraction operations, and release gates. Use whenever writing or reviewing queries, repositories, list/report/dashboard/export endpoints, background workers, cron/extraction jobs, migrations, caching, deployment or server config, or when asked "is this production ready", "will this scale", "review this for performance", "add Redis/cache/queue/replica", or before merging a data-heavy feature — even if the user never says "production". Complements coding-standard (style/API/forms/DoD), which this skill does not repeat.
---

# CHAMS — Production Engineering

Adapted from the team's Production Engineering Skill Guide (v1.0). Deployment is **on-premises, one
server**, ~200 concurrent users expected. Numbers below are starting hypotheses: measure on the real
server before treating them as targets. Repo rules in `CLAUDE.md` (layering, `withTransaction()`,
authorization per record, audit in the same transaction, read-only Oracle) win over anything here; and
`coding-standard` already covers code style, API shapes, forms, and the Definition of Done.

**Repo-fit note:** the source guide suggests a `src/modules/` layout. This repo uses
`src/features/<domain>/{actions,components,pages,repositories,services,validations}` — keep that;
don't reorganize. The guide's "no TypeScript" matches the repo. Redis, queues, ExcelJS/PDFKit are **not
installed**: adding any is a dependency decision, so flag it and get approval first (see Non-goals).

## 1. Architecture stance
- Modular monolith, one deployable. No microservices without a measured need.
- MySQL is the source of truth for operational writes. Redis (if ever added) is never the only copy of
  important data, and a cache miss or Redis outage must be safe.
- Operational data and BIS analytics stay logically separate (separate MySQL analytics schema).
- Request flow: page/API → authn → authz (permission + data scope) → validation → service → repository → DB.
- Prefer the simpler design over a new service, cache, queue, or abstraction. Say why if you add one.

## 2. Database & queries
Check each query you write or review against this list:
- One bounded, reusable pool; never a pool per request. Total connections = app processes + workers +
  scripts + reporting — compute it and keep it under MySQL's `max_connections` with headroom.
- Parameterized SQL only; select named columns, not `SELECT *`, in routine queries.
- Index columns used in joins, filters, sorts, uniqueness. Verify with `EXPLAIN` on realistic row counts.
- No N+1: use a deliberate join or one batched `WHERE id IN (...)` query.
- Lists are paginated with a **max page size** and bounded by date (CLAUDE.md rule 16). Consider cursor
  pagination for large or fast-changing sets (offset gets slow deep in).
- Related writes → one `withTransaction()`; keep transactions short (no external calls, no file/Oracle IO
  inside). Retry deadlocks a bounded number of times, and only if the work is safe to repeat.
- Make retryable writes idempotent: duplicate submit must not duplicate rows, notifications, or approvals
  (unique constraint or idempotency key, not just a disabled button).
- Expensive dashboards → summary tables or background aggregation, never live scans of big tables.
- Read replicas: not by default. Replicas lag, so consistency-sensitive reads can't use them. Don't add
  one "because 200 users" — measure first.
- Migrations: versioned, reviewed, tested against realistic data volume, with a backup and a recovery plan
  before running. Run as a controlled release step, never from every app instance at startup. Foreign
  keys, nullability, DECIMAL money, UTC timestamps, retention/deletion rules explicit.

## 3. Memory, CPU, processes
- Never load a whole large table to count, filter, or export it — use aggregates, pagination, batches,
  streaming.
- Heavy work (large exports, scheduled reports, Oracle extraction, bulk email, big transforms) runs in a
  background worker, not a request handler.
- Bound everything: worker concurrency, queue size, retry count, job duration. Add timeouts to DB and
  external calls. No unbounded `Promise.all` over big lists — use a concurrency limit.
- Close streams, file handles, timers, listeners, connections on every path including errors.
- Watch CPU, RAM, disk, heap/RSS, event-loop delay, DB connections, query latency, queue backlog.

## 4. Next.js / frontend performance
(Server/Client boundary basics are in `coding-standard` §4; this is the performance side.)
- Prefer Server Components for data pages; keep DB access in server-only modules.
- Set explicit caching policy. **Never put user-specific or sensitive data in a shared cache** unless the
  key, authorization, and invalidation are provably safe. After a write, invalidate only the affected data.
- One owner per data request — don't refetch the same thing from layout, page, and child widgets.
- Debounce search, cancel obsolete requests, avoid aggressive polling.
- Lazy-load heavy components (Recharts); virtualize very large tables; send only needed fields to the
  browser, not whole records. Check bundle size and network calls on a production build.

## 5. API data access
- Return only necessary fields — never whole DB rows or sensitive columns.
- Rate-limit and size-limit sensitive or expensive endpoints.
- Request IDs tie logs across one operation.
- Never trust client-provided role, employee ID, campus ID, price, approval status, or permissions.

## 5b. Files and uploads (use the shared engine — never roll your own)
- All file handling goes through `fileService` (`src/features/file/`). A module registers a **purpose** in
  `features/file/constants/file-constants.js` (its permission, size limit, allowed extensions) and calls
  `upload / requestAccess / openDownload / remove`. Never write to the storage driver, `stored_files`, `fs` or
  `FormData` yourself; never put a file in a column or under `public/`.
- Uploads stream (busboy) to a quarantine folder with limits, are type-checked from their bytes, **virus-scanned
  (fails closed)**, encrypted and stored on the separate SFTP server. Never read a whole upload into memory, never
  trust the client's name or MIME type, never skip the scan "for internal files".
- Downloads: `POST /api/files/:id/access` (permission at the **file's campus** + audit) → one-time 60-second link →
  decrypting stream with `no-store`. Never expose a storage path, a stable URL or the SFTP details.
- Administrator options (storage location; View / Download / Delete) come from `fileSettingsService` (table `file_settings`, purpose `*` global, a module's own purpose overrides it). A new module registers its purpose and, if it needs different defaults, saves purpose rows — it never reads `.env` for these and never adds its own switch. Secrets stay in `.env`. The storage location is locked while files exist.
- PDFs are shown by the canvas viewer (`pdf-canvas-viewer.jsx`), never an `<iframe>`/`<embed>` to the browser PDF viewer (it has Download/Print buttons that cannot be removed). Wrap anything shown in the modal in `ProtectedSurface`.
- Routes that stream large bodies must be excluded from the `proxy.js` matcher (Next buffers and truncates proxied
  bodies at 10 MB) and must authenticate and `assertSameOrigin` themselves.
- Production needs: Windows Defender ON, chrooted SFTP account, pinned host key, `FILE_ENCRYPTION_KEY` backed up
  off-server (losing it loses every file), `STORAGE_DRIVER=sftp`, `VIRUS_SCANNER=defender`. The mock scanner and local
  driver are refused in production; `ALLOW_INSECURE_TEST_BACKENDS` exists only for the e2e suite — never set it on a real server.

## 6. On-prem deployment & operations
Mostly outside app code, but raise these when asked about deployment or when a feature depends on them:
- Separate dev / staging / production config; secrets outside source control, restricted file permissions.
- Next.js runs as a managed long-lived service (restart policy, startup order). Reverse proxy (Nginx or
  equivalent) with deliberate TLS, request-size limits, and timeouts.
- MySQL/Redis are never exposed to user networks; bind to trusted interfaces, firewall them. The app uses
  a dedicated least-privilege MySQL account, never root. Remote access via VPN/gateway only.
- Log rotation and retention, disk-space alerts, time sync, health/readiness checks (no secrets in them).
- Backups kept **off** the app server and restored in regular drills; know RTO/RPO. Plan UPS/power and
  network-failure handling. An internal network is not a safe network.
- Runbooks: restart, rollback, DB recovery, failed jobs, credential rotation, security incident.
- Record the environment: server OS/CPU/RAM/disk/UPS, Node/Next/MySQL versions, LAN vs remote, process and
  worker counts, MySQL topology, backup target, RTO/RPO, auth/SSO approach. Missing items → ask, and log in
  `doc/plan/open-questions.md`; don't invent them.

## 7. Observability
- Structured logs: timestamp, level, request ID, route/job, duration, safe error metadata. Never log
  passwords, cookies, tokens, bank details, or unnecessary medical data.
- Track p50/p95/p99 latency, error rate, slow queries, pool saturation, lock waits, heap/RSS, event-loop
  delay, queue age, cache hit rate.
- Alert on disk exhaustion, repeated failures, backup failure, queue buildup, abnormal resource growth, downtime.
- "Works in local dev" is not evidence of production readiness.

## 8. BIS / Oracle extraction (operational view)
Hard rule first: **Oracle is production and strictly read-only** — only `withOracleReadOnly()`, never a raw
connection, never from a web request. Operationally:
- Worker-only, with checkpoints, bounded batches, timeouts, monitoring.
- Stable source keys + idempotent upserts so reruns never duplicate; watermarks on reliable change
  timestamps, or a reconciliation strategy agreed with the DBA.
- Backfill in resumable batches and reconcile counts/totals against Oracle.
- Track last success, lag, row counts, rejected rows, reconciliation differences.
- Metric definitions (sale, margin, returns, cancellations, time zones) are open questions — ask, don't guess.

## 9. Testing, load, release gates
Test priorities are in `coding-standard` §9. Production-specific additions:
- Permission matrix tests across roles, departments, campus, sensitive data.
- Migration test on a copy with realistic volume; backup-restore drill.
- Load test login, search, dashboards, lists, reports, concurrent writes at expected concurrency, sustained
  (not just a burst) and with recovery, on realistic (anonymized) data. Starting hypotheses: p95 < 500 ms
  ordinary operations, < 2 s common dashboards — adjust to measurements.
- **Stop the release** if a critical workflow fails, permissions leak data, a migration is unsafe, or a
  known critical/high security issue is open.

## 10. Review checklist
Use as the closing check on any data-touching change; report failures specifically, not just "looks good":
1. Server-side authorization enforced (and tested) for the right data scope?
2. Inputs validated, SQL parameterized?
3. Indexes appropriate; no N+1 or unbounded read?
4. Response limited to needed fields?
5. Can a retry duplicate writes, notifications, or approvals?
6. Transactions short, error paths handled?
7. Could this add API calls, CPU, memory, DB connections, or bundle size?
8. Sensitive values kept out of logs and shared caches?
9. Tests, migration, monitoring, recovery plan included?
10. Is it simpler than adding another service, cache, queue, or abstraction?

## Non-goals (push back if asked)
- No microservices split; no Redis or replica just because 200 users are expected; no broad caching of
  sensitive records; no heavy reports synchronously in request handlers; no DB change without backup,
  review, and a recovery plan. When Redis / a queue / a worker library is genuinely justified (defined need
  + measurement), propose it to the user as a dependency decision rather than adding it.

## Recommended order when starting from scratch
Inspect repo/schema/server → source control, env separation, secrets, migrations, CI gates, backups →
shared DB layer, auth, permissions, validation, audit, logging, errors → prove patterns in one real module
→ profiling, metrics, load tests, alerts → roll out per module → add Redis/replicas/workers only when
measurements demand it.
