# BIS Architecture (Business Intelligence System)

Version: 1.0 — from concept §18. **Planned after** authentication, session management, authorization and
audit are established (Phase 1 M1). Architecture and data contracts may be planned earlier; production
extraction and dashboards start only once access controls, monitoring and operational support are ready.

## 1. Principles

> **STRICT RULE — the Oracle EHR is a PRODUCTION system and CHAMS only READS from it.** Never insert,
> update, delete, merge, truncate, alter, create, grant, lock rows (`SELECT … FOR UPDATE`), call procedures,
> commit or run any other change — not in code, scripts, migrations, tests or by hand, in any environment
> that points at the real EHR. No exceptions without written approval from the EHR owner and the DBA.
> Enforced in layers: (1) the Oracle account has `SELECT` on approved views only; (2) every statement passes
> the SELECT-only guard `src/lib/bis/oracle-sql-guard.js`; (3) every query runs in `SET TRANSACTION READ ONLY`
> with auto-commit off and is rolled back (ended) afterwards; (4) a per-call time limit protects EHR
> availability. All Oracle access goes through `withOracleReadOnly()` in `src/lib/bis/oracle-readonly.js` —
> never open a raw `oracledb` connection elsewhere.

- The Hospital **EHR on Oracle Database 11g is the transactional source of truth**. The BIS **never writes
  back** to it.
- Data is extracted on a schedule into a **separate MySQL analytics store**; dashboards read only that store.
- Business definitions (what is a sale, margin, a converted request…) are **approved by Finance, Pharmacy
  and IT before development** — see `../plan/open-questions.md` B1–B9.
- Keep EHR availability the priority: throttle extraction, set query timeouts, coordinate the schedule with
  the EHR DBA.

## 2. Data flow

```
Oracle EHR (read-only) → scheduled extraction → validate & transform → MySQL BIS tables → BIS APIs → role-protected dashboards
```

- **Source access:** a dedicated **read-only Oracle account** limited to approved views/tables and columns.
  Prefer approved views or a documented extraction interface over undocumented transactional tables.
- **Where it runs:** server-side or in a controlled worker (`worker/`), never in the browser. Oracle
  credentials never reach client JavaScript. The EHR release is confirmed as **Oracle Database 11g 11.2.0.4.0** (64-bit,
  Linux); the driver is `oracledb` in thick mode (see Configuration below).
- **Schedule:** outside EHR peak usage; monitor query duration and source-system impact.
- **Visibility:** administrators see extraction status, last successful run, row counts, failures and
  reconciliation results; dashboards display the **latest successful data timestamp**.

### Configuration and connectivity check

Oracle settings are `ORACLE_*` environment variables (listed in `.env.example`), validated by
`src/lib/bis/oracle-config.js` — it reports missing variable **names** only and never prints the password.
The EHR is Oracle 11g, so the `oracledb` driver must run in **thick mode** with an Oracle Instant Client
(`ORACLE_CLIENT_LIB_DIR`; 19.x supports DB 11.2) — thin mode only supports 12.1+. `npm run bis:oracle-test`
(`worker/oracle-connection-test.js`) opens a `SET TRANSACTION READ ONLY` session, runs `SELECT … FROM DUAL`
and prints the server version and round-trip time. It does not extract anything.

**11.2.0.4 SQL constraints** — write every extraction query for it: no `FETCH FIRST n ROWS` / `OFFSET` (12c+),
use `ROWNUM` or analytic `ROW_NUMBER()` for paging and batching; no identity columns or `DEFAULT ON NULL`;
`VARCHAR2` is capped at 4000 bytes; no `JSON_*` functions; use `TO_TIMESTAMP`/`TIMESTAMP` columns (not just
`DATE`) as change watermarks where the source has them. 11.2.0.4 is past Oracle premier support, so keep the
read-only account and network path tightly scoped.

### Fetch worker, queue and tracking page

- **Analytics database:** a separate MySQL database (`BIS_DB_NAME`, default `chams_bis`) created and migrated by
  `npm run bis:migrate` (`database/analytics-migrations/`). Tracking tables: `etl_job_runs` (one row per fetch),
  `etl_run_logs` (a line per step), `etl_watermarks` (last successful fetch point per dataset), `etl_settings`
  (nightly on/off, time, re-check days, worker heartbeat).
- **Datasets** live in `src/features/bis/datasets/` — one file per dataset (Oracle table/view or SQL, columns and
  types, key and "last changed" column, target table). Dates are fetched as text and money as `DECIMAL` text so
  nothing is rounded or shifted. Add a dataset = a definition file + an analytics migration for its target table.
- **Web never fetches.** *Settings → Integrations → BIS data fetch* (`/settings/bis-fetch`, permissions
  `BIS.FETCH.VIEW` / `RUN` / `MANAGE`) queues a run; `worker/bis-worker.js` (`npm run bis:worker`, keep it running)
  executes queued runs one at a time and queues the **nightly** fetch (default 01:30 hospital time, previous day +
  3-day re-check; catches up if the worker was down). Only one worker can run (MySQL named lock); runs cut off by a
  restart are marked failed. Manual fetches and settings changes are audited in the operational audit trail.
- Oracle `DATE` values are assumed to be hospital-local time (Asia/Kolkata) — confirm with the DBA (open question B9).

## 3. Loads

| Process | Behaviour |
| --- | --- |
| Initial backfill | Batches over the agreed history; validate row counts and financial totals; restart checkpoint. Confirm available history and source retention first |
| Daily incremental | Rows created/changed since the last successful **watermark**, not merely "today's date" |
| Idempotency | Stable source transaction IDs + unique constraints / upserts — a re-run never duplicates |
| Late changes | Backdated postings, corrections, cancellations, returns → reprocess an agreed lookback window or use source change timestamps |
| Reconciliation | Compare daily counts/totals to approved Oracle reports/control queries; **flag differences, don't silently publish** |
| Publication | A load is "complete" only after validation |
| Failure recovery | Safe retry, logged errors, alert the responsible team, resume a failed batch without duplicating prior data |

## 4. MySQL analytics model

Keep the analytics schema **separate** from the operational schema (own schema/database, DB user,
migrations folder `database/analytics-migrations/`), even on one server. Do not copy the whole EHR
database unless a documented requirement justifies it.

| Layer | Prefix | Contents |
| --- | --- | --- |
| Staging / raw | `stg_` | source identifiers and extracted values for validation and repeatable transformation |
| Dimensions | `dim_` | date, item, department/location, supplier (where supported and approved) |
| Facts | `fact_` | pharmacy sales lines or daily aggregates; doctor-request/billing conversion; purchase facts |
| Summaries | `sum_` | daily / monthly / yearly metrics for fast dashboards |
| ETL control | `etl_` | job runs, watermarks, batch status, reconciliation results, data-quality exceptions |

Preserve source transaction IDs and extraction timestamps so any figure traces back to Oracle.

## 5. Security & performance

- Least-privilege service accounts, secret management, encrypted connections where supported, audited
  credential rotation.
- Dashboard permissions by role and scope (`BIS.*` permission codes); restrict financial/supplier detail as required.
- Never compute multi-year totals from large transaction tables per page load — use indexed summary tables,
  server-side pagination and bounded date filters.
- Extraction and aggregation run as scheduled/background jobs, never inside a web request.

## 6. Acceptance criteria (concept §18.10)

1. A daily job loads approved Oracle data **without writing to Oracle**.
2. A rerun creates no duplicate facts or totals.
3. A backfill can resume after failure and reconciles to approved source totals.
4. Dashboards show last refresh time and data-quality exceptions.
5. Pharmacy, request-conversion, margin and purchase formulas are documented and approved by owners.
6. Users see only the reports/data their roles permit.
7. Extraction load and report response times meet agreed targets without unacceptable EHR impact.

## 7. Delivery sequence

BIS-1 Oracle discovery → BIS-2 metric definitions → BIS-3 backfill proof of concept → BIS-4 daily pipeline →
BIS-5 analytics model → BIS-6 role-protected dashboards → BIS-7 load & user-acceptance testing. See
[`../plan/phase-roadmap.md`](../plan/phase-roadmap.md).
