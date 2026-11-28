# Punches In (slice 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (the repo's `executing-plans-lite` fits) or subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.
> **Repo rules override the skill defaults (CLAUDE.md):** the user commits manually — **no `git add` / `git commit` steps**; **write every test, run none** until the user approves (`npm test`, `test:integration`, `test:e2e`); never open a browser or Playwright unasked; **show migration `0075` to the user before it is applied and never run `db:migrate` yourself**; the shell has `NODE_ENV=development`, so verify the build with `NODE_ENV=production npm run build`. "Verify" steps here mean `npm run lint` and that build only.

**Goal:** Copy every new punch from the ZK software's database (read-only) into new Ahanex tables, matched to employees by Emp No, with a Settings → HRM → **Punch sync** page that shows the sync, its devices and its runs.

**Architecture:** A worker (`worker/punch-worker.js`, the HR worker's shape) polls `zketco_tmck.iclock_transaction` by id watermark through a SELECT-only reader, and writes `attendance_punches` in one transaction per batch together with the watermark. A pure module normalises a ZK row (time zone, bad clocks); a service owns the sync and the page's actions; the page follows the Settings pages' pattern.

**Tech Stack:** Next.js 16 (JS), `mysql2` (also for the ZK source, no new package), `node-cron` (installed), zod, shadcn/ui, Vitest, Playwright (written, not run).

**Spec:** `doc/plan/design-hrm-attendance-punches.md` (approved 2026-11-25, decisions P1-P13; read it first). This plan is slice **S1** only: no rule engine, no rules master, no My attendance.

## Global Constraints

- CLAUDE.md rules 1-17. Layering Server Action → service → repository; one `withTransaction()` per write with `auditService.record(..., conn)` for **user** changes (settings, device flag, run request). The worker's own writes are recorded in `attendance_sync_runs`, not in the audit trail.
- **The ZK database is read-only for Ahanex:** one reader module (`src/lib/zk/zk-readonly.js`), SELECT statements built from constants only, `SET SESSION TRANSACTION READ ONLY` on every connection, the table name validated (`^[A-Za-z0-9_]+$`). Nothing else imports it. Credentials only from `.env` (`ZK_DB_HOST/PORT/USER/PASSWORD/NAME`, `ZK_PUNCH_TABLE`), never logged, never in an error message or run row, never sent to the browser.
- ZK `punch_time` is **India local time** (UTC+05:30, no daylight saving); Ahanex stores UTC `DATETIME(3)`. A punch before `2020-01-01` (local) or more than one day ahead of now is `BAD_TIME`: stored, never matched or used.
- `punch_state` is **not** trusted as in / out; it is stored as information only.
- The watermark is the ZK `id` (it has gaps: never a count); it moves **in the same transaction** as the punches it covers. First run: the watermark starts just before the first id uploaded on or after `start_date` (default 2026-10-01); the older rows are not copied.
- Batches of 5,000 rows, at most 20 batches per run; punches inserted with `INSERT IGNORE` on `UNIQUE (campus_id, source_id)` (idempotent).
- Employees are identified by Emp No (`employees.employee_no`); the internal `emp_id` is never selected or shown.
- Strict shadcn, `Field` / `FieldLabel` / `FieldError`, theme tokens only, light / dark / mobile width. Navigation only in `src/constants/nav.js`. **No new npm package.**
- Tests are written with each task and not run; each task names its test files.

## Review Focus

1. **A failed poll:** the connection drops half way, or a batch insert fails → the watermark and the punches stay exactly as before; the next poll reads the same rows; nothing doubled — tested in Task 5 (integration) and Task 4.
2. **The same ZK row twice** (overlapping runs, a restart): inserted once — Task 5.
3. **Bad device clocks** (year 2000, next year): stored as BAD_TIME, not matched, not counted as matched — Tasks 2 and 5.
4. **An employee added to Ahanex after the punches arrived:** the earlier UNMATCHED punches match on a later run — Task 5.
5. **No secret leaves the server:** a connection error shows a generic message on the page and in the run row, never the host, user or password — Tasks 3 and 4.

## File Structure

New feature `src/features/attendance/`:

| File | Responsibility |
| --- | --- |
| `constants/attendance-constants.js` | batch size, max batches, interval bounds, match statuses, run statuses, bad-time bounds |
| `rules/zk-punch.js` | pure: `zkLocalToUtc`, `isBadPunchTime`, `normalizeZkRow`, `planBatch` |
| `repositories/attendancePunchRepository.js` | SQL for the four tables |
| `services/punchSyncService.js` | `runOnce` (worker), `getStatus`, `saveSettings`, `requestRun`, `setTerminalCounts`, `listRuns` |
| `validations/punch-sync-validation.js` | zod: settings, terminal flag, runs page |
| `actions/punch-sync-actions.js` | `savePunchSyncSettingsAction`, `requestPunchRunAction`, `setTerminalCountsAction` |
| `pages/punch-sync-page.js` | the Settings page |
| `components/punch-sync-status.jsx`, `punch-sync-settings-form.jsx`, `terminals-table.jsx`, `runs-table.jsx` | UI |
| `test/`, `integration/` | per task |

Other new files: `database/migrations/0075_create_attendance_punches.sql`, `src/lib/zk/zk-readonly.js` (+ `src/lib/zk/test/`), `worker/punch-worker.js`, `doc/plan/runbook-punch-worker.md`, `src/app/(portal)/(settings)/settings/hrm/punch-sync/page.js` + `loading.js`, `e2e/punch-sync.spec.js`. Modified: `src/constants/permission-catalogue.js`, `src/constants/nav.js` (item + `HR.PUNCHSYNC.` in the Settings module prefixes), `package.json` (script `punch:worker`), `.env.example` (done), `Version.MD`, `doc/plan/phase-1-platform-foundation.md`, `doc/plan/open-questions.md`.

Reuse, do not copy: `withTransaction` (`@/lib/db/transaction`), `auditService`, `runAction`, `requireUser` / `requirePagePermission` / `holdsAnywhere` (`@/lib/auth`), `parsePage` / `pageInfo` / `Pager`, the HR worker's structure (named lock, heartbeat, orderly shutdown, `--import ./worker/register.mjs`), the leave credit policy page/form as the Settings page pattern, `unwrapAction` + `notifyError` + `useOnlineStatus` in client forms.

---

### Task 1: Migration 0075, rights, menu

**Files:**
- Create: `database/migrations/0075_create_attendance_punches.sql`, `src/features/attendance/constants/attendance-constants.js`, `src/features/attendance/integration/attendance-schema.test.js`
- Modify: `src/constants/permission-catalogue.js`, `src/constants/nav.js`, `src/constants/test/permission-catalogue.test.js`, `src/constants/test/hr-settings-menu.test.js` (new) or the existing settings menu tests

**Interfaces:**
- Produces: tables `attendance_punches`, `attendance_terminals`, `attendance_sync_state`, `attendance_sync_runs`; rights `HR.PUNCHSYNC.ACCESS | VIEW | EDIT`; nav item "Punch sync" `/settings/hrm/punch-sync`; the constants file (`PUNCH_BATCH_SIZE = 5000`, `PUNCH_MAX_BATCHES = 20`, `INTERVAL_MIN = 1`, `INTERVAL_MAX = 60`, `MATCH_STATUS`, `RUN_STATUS`, `RUN_TRIGGER`, `BAD_TIME_BEFORE = '2020-01-01'`, `ZK_LOCAL_OFFSET_MINUTES = 330`).

- [ ] **Step 1: Write the schema test** (integration; style of `roster-schema.test.js`): the four tables exist; `UNIQUE (campus_id, source_id)` refuses a second punch with the same source id; `UNIQUE (campus_id, terminal_sn)`; `interval_minutes` outside 1-60 refused; one `attendance_sync_state` row per campus, seeded with `start_date = '2026-10-01'`, `enabled = 0`, `last_source_id` NULL; the three rights exist, `SUPER_ADMIN` / `ADMIN` hold all three, `HR_MANAGER` holds ACCESS and VIEW only.
- [ ] **Step 2: Write the migration** (header comment like `0074`). Columns exactly as in the design's "Data" section (`attendance_punches`, `attendance_terminals`, `attendance_sync_state`, `attendance_sync_runs`) with these decisions: `attendance_punches.id BIGINT UNSIGNED AUTO_INCREMENT`, `source_id BIGINT UNSIGNED NOT NULL`, `verify_type SMALLINT NULL`, `punched_at DATETIME(3) NOT NULL`, FK `employment_id → employments`; indexes `(employment_id, punched_at)`, `(match_status, source_code)`, `(punched_at)`. `attendance_sync_state`: `id, campus_id UNIQUE, source_name VARCHAR(20) DEFAULT 'ZK', last_source_id BIGINT UNSIGNED NULL, start_date DATE NOT NULL, enabled TINYINT(1) DEFAULT 0, interval_minutes SMALLINT UNSIGNED DEFAULT 2 CHECK 1..60, run_requested_at DATETIME(3) NULL, heartbeat_at DATETIME(3) NULL, last_punch_at DATETIME(3) NULL, updated_at, updated_by`. `attendance_sync_runs`: `status ENUM('RUNNING','OK','FAILED')`, `run_trigger ENUM('SCHEDULE','MANUAL')`, `error_message VARCHAR(300) NULL`, INDEX `(campus_id, started_at)`. Seed one state row per campus (`INSERT IGNORE ... SELECT id, '2026-10-01' FROM campuses`). Rights `HR.PUNCHSYNC.ACCESS` "Open the Punch sync menu", `.VIEW` "See the punch sync status, devices and runs", `.EDIT` "Change the punch sync settings and which devices count for attendance". **Show the migration to the user; do not run it.**
- [ ] **Step 3: Catalogue and nav.** Add the three codes and the menu label `{code: "HR.PUNCHSYNC", label: "Punch sync"}`; in `nav.js` add `{title: "Punch sync", url: "/settings/hrm/punch-sync", icon: Fingerprint (or any available lucide icon), access: "HR.PUNCHSYNC.ACCESS"}` to the "HRM settings" group after "Leave credit policy", and `"HR.PUNCHSYNC."` to the Settings module's `permissionPrefixes`. Extend the catalogue test and add a menu test (item present, right in the catalogue).
- [ ] **Step 4: Verify:** `npm run lint`.

---

### Task 2: Pure rules — normalising a ZK row

**Files:**
- Create: `src/features/attendance/rules/zk-punch.js`
- Test: `src/features/attendance/test/zk-punch.test.js`

**Interfaces (pure; no I/O; no clock except the `nowMs` argument):**
- `zkLocalToUtc(text) -> 'YYYY-MM-DD HH:MM:SS.mmm'`: `text` is the ZK `punch_time` as MySQL text (`'2026-11-25 13:50:27.000000'` or without fraction), India local; returns the UTC instant 5 h 30 min earlier, milliseconds kept (microseconds truncated).
- `isBadPunchTime(utcText, nowMs) -> boolean`: true when the UTC instant is before `2019-12-31 18:30:00` (= 2020-01-01 local) or later than `nowMs + 86_400_000`.
- `normalizeZkRow(row, nowMs) -> { sourceId: number, sourceCode: string, punchedAt: string, punchState: string | null, verifyType: number | null, terminalSn: string | null, alias: string | null, area: string | null, badTime: boolean }`: `sourceCode` = `emp_code` trimmed and cut to 20; empty strings become null.
- `planBatch(rows, matches, nowMs) -> { punches, terminals, counts, toSourceId }`: `matches` is a `Map<emp_code string, employmentId number>`; `punches` = one object per row `{ sourceId, sourceCode, employmentId | null, punchedAt, punchState, verifyType, terminalSn, matchStatus: 'MATCHED' | 'UNMATCHED' | 'BAD_TIME' }` (BAD_TIME never matched, even when the code is known); `terminals` = `Map<terminalSn, { alias, area, count, lastPunchAt }>` over rows that are **not** BAD_TIME and have a serial; `counts = { read, matched, unmatched, badTime }`; `toSourceId` = the highest `sourceId` in the batch (rows are in id order; null for an empty batch).

- [ ] **Step 1: Write the tests** with these cases: `zkLocalToUtc('2026-11-25 13:50:27.000000') = '2026-11-25 08:20:27.000'`; `'2026-11-25 00:10:00'` → `'2026-11-24 18:40:00.000'` (previous day); microseconds truncated (`.123456` → `.123`); `isBadPunchTime`: year 2000 is bad, `2020-01-01 00:00:00` local is **not**, one second before it (`2019-12-31 23:59:59` local) is bad, `now + 1 day` is fine, `now + 1 day + 1 s` is bad; `normalizeZkRow`: trims `' 1234 '`, cuts a 25-character code to 20, blank terminal becomes null, `verify_type` 18 stays a number, a non-numeric `verify_type` becomes null; `planBatch`: matched / unmatched / bad-time counts add up to `read`; a bad-time row with a known code is `BAD_TIME` not `MATCHED`; terminals count only usable rows, keep the latest `lastPunchAt`, and the alias of the latest row; `toSourceId` is the max id, null for `[]`.
- [ ] **Step 2: Implement** `zk-punch.js` to those signatures (UTC maths with `Date.UTC`, never the machine's zone; constants from Task 1).
- [ ] **Step 3: Verify:** `npm run lint`.

---

### Task 3: The read-only ZK reader

**Files:**
- Create: `src/lib/zk/zk-readonly.js`
- Test: `src/lib/zk/test/zk-readonly.test.js`

**Interfaces (`import "server-only"`):**
- `zkConfigFromEnv(env = process.env) -> { host, port, user, password, database, table }`; throws `ZK_NOT_CONFIGURED` (a plain `Error` with that message, no values in it) when host, user, password or database is empty; `table` defaults to `iclock_transaction` and must match `^[A-Za-z0-9_]+$` (else the same kind of error).
- `assertSelectOnly(sql) -> void`: throws unless the statement, trimmed, starts with `SELECT` (case-insensitive) and contains no `;`.
- `createZkReader(config) -> { readAfter(lastId, limit), firstIdAtOrAfter(localDate), maxId(), ping(), close() }` over a `mysql2` pool (`connectionLimit 2`, `connectTimeout 10 s`, `dateStrings: true`, **every connection runs `SET SESSION TRANSACTION READ ONLY`**; every statement goes through `assertSelectOnly`):
  - `readAfter(lastId: number, limit: number) -> rows[]`: `SELECT id, emp_code, punch_time, punch_state, verify_type, terminal_sn, terminal_alias, area_alias FROM <table> WHERE id > ? ORDER BY id LIMIT <limit>` (limit clamped 1-5000, written into the text as an integer).
  - `firstIdAtOrAfter(localDate: 'YYYY-MM-DD') -> number | null`: `SELECT MIN(id) AS id FROM <table> WHERE upload_time >= ?` (one scan, once); null when none.
  - `maxId() -> number`; `ping() -> true` (a `SELECT 1`).
  - Errors are rethrown as `Error('The ZK database could not be read.')` with the original kept only in `error.cause` (never in `message`), so a caller can show the message safely.

- [ ] **Step 1: Write the unit tests** (no database): `zkConfigFromEnv` returns the values, defaults the table, throws `ZK_NOT_CONFIGURED` for each missing value, rejects a table name with a space, a dot, a semicolon or a backtick, and **no thrown message contains the password**; `assertSelectOnly` accepts `SELECT 1` and `  select id FROM t`, and refuses `INSERT`, `UPDATE`, `DELETE`, `DROP`, `CALL`, `SET`, `SELECT 1; DELETE FROM t`, and an empty string.
- [ ] **Step 2: Implement** the module. Nothing outside `src/lib/zk` and the worker may import it.
- [ ] **Step 3: Verify:** `npm run lint`.

---

### Task 4: Repository and the sync service

**Files:**
- Create: `src/features/attendance/repositories/attendancePunchRepository.js`, `services/punchSyncService.js`, `validations/punch-sync-validation.js`
- Test: `src/features/attendance/test/punch-sync-service.test.js`, `punch-sync-validation.test.js`

**Interfaces — repository (SQL only, `conn = db` last):** `getState(campusId, conn)`, `lockState(campusId, conn)` (FOR UPDATE), `updateState(campusId, patch, userId, conn)` (`enabled`, `interval_minutes`, `start_date`, `last_source_id`, `run_requested_at`, `heartbeat_at`, `last_punch_at`), `findEmploymentIdsByEmpNo(codes: string[], conn) -> Map<code, employmentId>` (through `employees.employee_no` of the campus; a code with several terms maps to its one employment; chunks of 500), `insertPunches(campusId, punches, conn) -> insertedCount` (chunks of 500, `INSERT IGNORE`), `upsertTerminals(campusId, terminals, conn)` (insert, or add to `punch_count`, move `last_punch_at` forward, refresh alias and area; never change `counts_for_attendance`), `listUnmatched(campusId, limit, conn)`, `markMatched(rows: [{ id, employmentId }], conn)`, `createRun(campusId, trigger, conn) -> id`, `updateRun(id, patch, conn)`, `finishRun(id, { status, errorMessage }, conn)`, `listRuns(campusId, { limit, offset })`, `countRuns`, `listTerminals(campusId)`, `setTerminalCounts(campusId, terminalId, flag, userId, conn)`, `stats(campusId) -> { punchesToday, lastPunchAt, unmatched, badTime }`.

**Interfaces — service:**
- `punchSyncService.runOnce({ campusId, reader, trigger, nowMs = Date.now() }) -> { status: 'OK' | 'FAILED' | 'SKIPPED', rowsRead, rowsInserted, rowsMatched, rowsUnmatched, rowsBadTime }` — the worker's unit (no actor; not audited): returns `SKIPPED` when the state is disabled and the trigger is `SCHEDULE`. Steps: create the run row; if `last_source_id` is null set it to `(await reader.firstIdAtOrAfter(start_date)) - 1`, or to `maxId()` when none, and save it; loop up to `PUNCH_MAX_BATCHES`: `rows = reader.readAfter(watermark, PUNCH_BATCH_SIZE)`; stop when empty; `matches = findEmploymentIdsByEmpNo(codes)`; `plan = planBatch(...)`; **one `withTransaction`**: `insertPunches`, `upsertTerminals`, `updateState({ last_source_id: plan.toSourceId, last_punch_at })`, add the counts to the run; advance `watermark`; stop when the batch had fewer than `PUNCH_BATCH_SIZE` rows. After the loop re-match up to 5,000 UNMATCHED punches (`listUnmatched` → `findEmploymentIdsByEmpNo` → `markMatched`). On any error: roll back that batch, `finishRun FAILED` with the **generic** message (`error.message` of the reader, never the raw driver error), watermark untouched.
- `getStatus(actor) -> { state: { enabled, intervalMinutes, startDate, lastSourceId, lastPunchAt, heartbeatAt, runRequestedAt }, workerAlive: boolean (heartbeat < 3 minutes old), stale: boolean (enabled, worker alive, last punch older than 6 hours on a weekday morning is NOT a rule: use "no run finished OK in the last 3 x interval"), stats, terminals, configured: boolean (the `.env` values exist), runs: recent 10 }` — needs `HR.PUNCHSYNC.VIEW` campus-wide; never contains a credential.
- `saveSettings(actor, { enabled, intervalMinutes, startDate })` — `HR.PUNCHSYNC.EDIT` campus-wide; `startDate` may change only while `last_source_id` is null, else `validation('The start day cannot change after the first import.')`; audit `PUNCH_SYNC_SETTINGS_CHANGED` (the values, no secrets).
- `requestRun(actor)` — `EDIT`; sets `run_requested_at = now`; audit `PUNCH_SYNC_RUN_REQUESTED`; refused when `ZK_DB_*` are not configured.
- `setTerminalCounts(actor, terminalId, countsForAttendance)` — `EDIT`; the terminal must belong to the campus; audit `PUNCH_TERMINAL_CHANGED` (serial, new value).
- `listRuns(actor, { page, pageSize })` — `VIEW`; bounded and paginated.
- Validation: `punchSyncSettingsSchema { enabled: boolean, intervalMinutes: int 1-60, startDate: real date 'YYYY-MM-DD' between 2020-01-01 and today + 1 day }`, `terminalCountsSchema { terminalId: int, countsForAttendance: boolean }`, `runsPageSchema`.

- [ ] **Step 1: Write the unit tests** (mocked repository, reader and `withTransaction`; style of `leave-ledger-service.test.js`): `runOnce` — disabled + SCHEDULE is `SKIPPED` with no reader call; first run sets the watermark from `firstIdAtOrAfter(start_date) - 1`, or from `maxId()` when there is no row; a normal run inserts each batch in one transaction with the watermark update inside it; stops on a short batch; stops after `PUNCH_MAX_BATCHES`; a reader error → run FAILED, **no transaction committed after the failing read**, watermark not updated, the stored message is the generic one and contains no host / user / password; an error inside the batch transaction → FAILED, the watermark call is part of the rolled-back transaction (assert it was made with the transaction's `conn`); re-match runs after the batches and only touches UNMATCHED rows; MANUAL runs even when disabled. Service reads / writes — `getStatus` forbidden without VIEW, never includes a password or user (JSON search), `workerAlive` from the heartbeat age; `saveSettings` — forbidden without EDIT (a scoped EDIT does not count), the start day refused after the first import, audit row inside the transaction without secrets; `requestRun` refused when not configured; `setTerminalCounts` refuses a terminal of another campus and audits. Validation tests: interval 0 and 61 refused, a future start day beyond tomorrow refused, a bad date refused.
- [ ] **Step 2: Implement** repository, service and validation to the signatures above.
- [ ] **Step 3: Verify:** `npm run lint`.

---

### Task 5: Integration tests against a stand-in ZK table

**Files:**
- Test: `src/features/attendance/integration/punch-sync.test.js`

- [ ] **Step 1: Write the integration test** (`chams_test`): the stand-in for the ZK database is a throwaway table `zk_standin_iclock` created in `chams_test` with the same column names as the real one (`id INT PK, emp_code, punch_time DATETIME(6), punch_state, verify_type, terminal_sn, terminal_alias, area_alias, upload_time DATETIME(6)`), dropped in `afterAll`; a reader is built by `createZkReader` with `host/port/user/password/database` of the test connection and `table: 'zk_standin_iclock'`; an employee with a known Emp No is created with `createTestEmployee`. Cases: (1) first run starts at `start_date` — rows uploaded before it are not copied; (2) a second run copies only the new rows, the same row is never inserted twice (run twice, count once); (3) `punch_time` is stored as UTC (13:50 local → 08:20 UTC); (4) unknown code → `UNMATCHED`; after the employee is added, the next run turns those into `MATCHED` with the employment id; (5) year-2000 and next-year punches → `BAD_TIME`, not matched, not in the terminal counts; (6) terminals are created with alias, area and counts, `counts_for_attendance` stays 1, and a manual change of the flag survives later runs; (7) a failing source (the table renamed mid-way) → run `FAILED`, watermark and punches unchanged, then recovers on the next run; (8) a run with more rows than `PUNCH_BATCH_SIZE` takes several batches (patch the constant via a parameter or insert 5,001 rows); (9) `runOnce` with a reader whose `readAfter` throws on the second batch leaves the first batch committed and the watermark at the first batch's last id (batches are independent transactions).
- [ ] **Step 2: Verify:** `npm run lint`.

---

### Task 6: The worker and the runbook

**Files:**
- Create: `worker/punch-worker.js`, `doc/plan/runbook-punch-worker.md`
- Modify: `package.json` (`"punch:worker": "node --import ./worker/register.mjs worker/punch-worker.js"`)
- Test: `src/features/attendance/test/punch-worker-schedule.test.js` (the pure due-check), `src/features/attendance/rules/sync-schedule.js`

**Interfaces:**
- `isSyncDue({ enabled, intervalMinutes, lastStartedAtMs, runRequestedAt, nowMs }) -> 'MANUAL' | 'SCHEDULE' | null` (pure, `rules/sync-schedule.js`): `'MANUAL'` when a run was requested; `'SCHEDULE'` when enabled and (never run, or `now - lastStartedAt >= intervalMinutes * 60_000`); else null.
- `worker/punch-worker.js` (the HR worker's shape): named lock `chams_punch_worker` (`GET_LOCK`, exit if taken); on start mark RUNNING runs as FAILED ("The worker restarted..."); every 10 seconds: write `heartbeat_at`, read the state, ask `isSyncDue`, and call `punchSyncService.runOnce` with a reader built from `zkConfigFromEnv()` (a missing configuration is logged once per minute and skips the tick); one run at a time; clears `run_requested_at` when a manual run starts; orderly shutdown on SIGINT / SIGTERM (finish the running batch, release the lock, close both pools). It logs counts only — never a credential.

- [ ] **Step 1: Write the schedule tests:** a manual request wins even when disabled; enabled and never run → SCHEDULE; enabled, 1 minute after a 2-minute interval → null, at 2 minutes → SCHEDULE; disabled and no request → null.
- [ ] **Step 2: Implement** `sync-schedule.js`, the worker and the script. Write the runbook (what it does, how to run and keep it running like the HR worker, the `.env` values, how to read the Punch sync page, the read-only account and the SQL to create it for another server address, what to do when the ZK server is down).
- [ ] **Step 3: Verify:** `npm run lint`.

---

### Task 7: The Punch sync page

**Files:**
- Create: `src/features/attendance/actions/punch-sync-actions.js`, `pages/punch-sync-page.js`, `components/punch-sync-status.jsx`, `punch-sync-settings-form.jsx`, `terminals-table.jsx`, `runs-table.jsx`, `src/app/(portal)/(settings)/settings/hrm/punch-sync/page.js`, `loading.js`
- Test: `src/features/attendance/test/punch-sync-status.test.jsx`, `punch-sync-settings-form.test.jsx`, `terminals-table.test.jsx`, `runs-table.test.jsx`, `punch-sync-actions.test.js`

**Interfaces:**
- Actions (`"use server"`, `runAction`, `revalidatePath("/settings/hrm/punch-sync")`): `savePunchSyncSettingsAction(data)`, `requestPunchRunAction()`, `setTerminalCountsAction(data)`.
- Page (`requirePagePermission(actor, "HR.PUNCHSYNC.ACCESS")`; `FORBIDDEN` → `forbidden()`; `canEdit = holdsAnywhere(actor, "HR.PUNCHSYNC.EDIT")`; header with `BackButton href="/settings/hrm"`): `PunchSyncStatus` (cards: *Worker* alive / not running with the last heartbeat; *Source* "Configured" / "Not configured — set the ZK_DB values in .env" (never the values); *Last punch received*; *Punches today*; *Unmatched* (a punch whose code is not an Emp No yet) and *Bad clock* counts; a warning banner when enabled and the worker is not alive or no run finished OK in 3 x interval), `PunchSyncSettingsForm` (Switch "Copy punches from the ZK software", Input interval minutes 1-60, Input date start day — disabled with the sentence "The start day cannot change after the first import." once `lastSourceId` is set; Save; **Run now** button, disabled while a request is pending or when not configured; read-only without EDIT), `TerminalsTable` (serial, alias, area, punches, last punch, Switch "Counts for attendance", an explanation line "Switch a lift or door controller off"), `RunsTable` (started, trigger, status badge, read / new / matched / unmatched / bad clock, a short error line, paginated 10).
- Dates and times are shown in India time; no credential or SQL text anywhere.

- [ ] **Step 1: Write the tests:** status — shows "Not configured" and no run button action when not configured, the alive / not-running text from the heartbeat, the stale banner, **no element contains a host, user or password string** (render with `status` containing none, and assert the text does not match `/password|ZK_DB_USER/i` except the instruction line); form — switch / interval / date validation messages, the date disabled with the sentence after the first import, read-only for a user without EDIT, Save calls the action once with `{ enabled, intervalMinutes, startDate }`, a server error keeps the values and shows the message, offline disables Save and Run now; terminals — one row per device, the switch calls the action with the terminal id and the new value, disabled without EDIT, empty state "No device has punched yet"; runs — status badges, the error line, pager; actions — each calls `runAction` and revalidates the page.
- [ ] **Step 2: Implement** the page, components and actions.
- [ ] **Step 3: Verify:** `npm run lint` and `NODE_ENV=production npm run build`.

---

### Task 8: E2E (written, not run), docs and checklist

**Files:**
- Create: `e2e/punch-sync.spec.js`
- Modify: `Version.MD`, `doc/plan/phase-1-platform-foundation.md`, `doc/plan/open-questions.md`, `doc/plan/design-hrm-attendance-punches.md` (status line)

- [ ] **Step 1: Write `e2e/punch-sync.spec.js`** (style of `e2e/duty-roster.spec.js`): as the Super Administrator open Settings → HRM → Punch sync; the status cards render and say "Not configured" (the e2e server has no `ZK_DB_*`); the settings form saves the interval and start day and the audit trail gets the row (`PUNCH_SYNC_SETTINGS_CHANGED`); a terminal row inserted straight into `attendance_terminals` shows with its switch, and flipping the switch changes `counts_for_attendance`. No real ZK connection in e2e.
- [ ] **Step 2: Docs:** `Version.MD` entry (what the page shows, the new tables, migration `0075` not applied, the worker `npm run punch:worker`, the read-only account, tests written not run); tick S1 in the phase checklist; add the open items to `open-questions.md` ("Attendance punches": Q2-Q4 answered, the production server's address needs the same grant, retention of punches not decided); status line in the design doc: "S1 built per `plan-hrm-attendance-punches-s1.md`".
- [ ] **Step 3: Final verify:** `npm run lint` and `NODE_ENV=production npm run build`; report the files added, the migration awaiting the user's approval (`npm run db:migrate`, then switch the sync on in the page and start `npm run punch:worker`), and the test commands for when they approve.

---

## Self-review

- **Spec coverage:** tables and seeded state (Task 1); reading the ZK database read-only, watermark, start day, bad time, terminals, re-match (Tasks 2-5); the worker and its runbook (Task 6); the Punch sync page with status, settings, devices and runs (Task 7); decisions P1-P13 are reflected (P9/P10 `.env`, P11 default on, P13 start day). Not in this plan: the rule engine, the rules master, My attendance (slices S2, S3).
- **Names consistent:** `planBatch`, `normalizeZkRow`, `runOnce`, `isSyncDue`, `createZkReader` / `readAfter` / `firstIdAtOrAfter` / `maxId`, `HR.PUNCHSYNC.*` used identically across tasks.
- **Open risk for the builder:** `getStatus.stale` is defined as "no run finished OK in the last 3 x interval", nothing about clock times of the day; the first-run `MIN(id) ... WHERE upload_time >= ?` scans the whole table once (about 5.6 million rows): give that query a 120-second timeout and run it only when the watermark is null.
