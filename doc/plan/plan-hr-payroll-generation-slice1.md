# Payroll generation — slice 1 (menu, month lock, pre-check, run, review) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Payroll menu whose first screen, Payroll generation, lets HR pick an organization and month, pass a pre-check, freeze the month, run an attendance-based gross/net calculation in the background, review it, and Cancel (Finalise exists but is switched off until slice 3).

**Architecture:** A new `payroll` feature (Server Action -> service -> repository). One table `payroll_periods` is the lock; one function `assertMonthOpen(conn, organizationId, date)` is called inside the transaction of every write path that feeds pay. The run is a chunked, resumable background job (a new `worker/payroll-worker.js`, modelled on `hr-worker.js`) that stores a per-employee snapshot in `payroll_run_lines` / `payroll_run_line_items`. No statutory amounts in this slice.

**Tech Stack:** Next.js 16 App Router (JS), MySQL 8 via `mysql2/promise`, zod, React Hook Form, shadcn/ui, TanStack Table, Vitest. **No new npm package.**

**Spec:** `doc/plan/design-hr-payroll-generation.md` (sections 4, 8, 9 — owner answers included). Read it first.

## Global Constraints

- **Tests: write them all, run none** (CLAUDE.md). Where TDD says "run to see it fail / pass", the check is `npm run lint` (and `NODE_ENV=production npm run build` at the end). Report the commands for the owner to run: `npm test`, `npm run test:integration`.
- **No `git add` / `git commit`.** The user commits manually. **Do not apply migrations.** Write `0084` and say it is unapplied.
- **Ask before:** adding `npm run payroll:worker` to `package.json` (a script, no dependency) and before touching auth/authorization files. New permission codes go through `src/constants/permission-catalogue.js` (+ its test) and `npm run db:seed` — flag this to the owner.
- No new npm package. shadcn/ui and theme tokens only; no hard-coded hex; `Field`/`FieldLabel`/`FieldError`; no native `<select>`. JavaScript only, no classes, `async/await`.
- Money is `DECIMAL(12,2)`; the pool returns it as a **string**; arithmetic in integer **cents** only. Never `Number(amount)` for sums or `float`.
- Employees are shown by **Emp No only**, never Emp ID. Timestamps UTC `DATETIME(3)`; dates `DATE`; read DATE as `'YYYY-MM-DD'` text (`DATE_FORMAT`).
- Audit rows (`auditService.record()`, same transaction) hold ids, action and month — **never an amount, total or percentage**. Reading amounts writes one `SENSITIVE_READ` row and needs `PAYROLL.VIEW` + the user's sensitive-data switch (as the Wages screen does).
- **No statutory rate, ceiling or slab anywhere in code.** Finalise is **disabled**: `FINALISE_ENABLED = false` in `payroll-constants.js`; the service refuses it with a plain message.
- Lists are paginated and bounded. Light/dark/mobile. Mutating forms show offline state (`useOnlineStatus()`). Services authorize (permission + scope); actions use `runAction`.
- The lock is per organization and month; the organization is the employee's **on the date of the data** (effective-dated `employment_assignments.organization_id`), not the actor's.

## Review Focus

Failure modes the spec implies; each has a test in the owning task.

1. A run started twice for the same organization/month (two clicks, two tabs) -> exactly one lock; the second is refused (Task 3).
2. A write path missed by the guard (a late leave approval, a roster save, a wage line dated inside a locked month) -> refused with the lock message (Task 5, one test per path).
3. Cancel while the job is mid-chunk -> the job stops at the next chunk, writes nothing more, the period ends `OPEN` with no half lines (Task 7).
4. Worker restart mid-run -> resumes from the last finished chunk; no employee is calculated twice (Task 7).
5. An employee who joined or left mid-month, or transferred organization mid-month -> paid days only for the days in that organization/employment (Task 6).
6. Negative net pay or missing data for one employee -> an exception row; the run continues for others (Task 6).

## File Structure

Create `src/features/payroll/` with: `constants/payroll-constants.js`, `rules/{period-state.js, proration.js, month.js}`, `repositories/{payrollPeriodRepository.js, payrollPrecheckRepository.js, payrollRunRepository.js}`, `services/{payrollLockGuard.js, payrollPrecheckService.js, payrollPeriodService.js, payrollCalcService.js, payrollRunJob.js, payrollReviewService.js}`, `validations/payroll-validation.js`, `actions/payroll-actions.js`, `components/*`, `pages/payroll-generation-page.js`, `test/*`, `integration/*`. Route `src/app/(portal)/(hr)/hr/payroll/{page.js,loading.js}`. Worker `worker/payroll-worker.js`. Migration `database/migrations/0084_create_payroll_periods.sql`.

---

### Task 1: Migration 0084, permissions and the Payroll menu

**Files:**
- Create: `database/migrations/0084_create_payroll_periods.sql`
- Modify: `src/constants/permission-catalogue.js`, `src/constants/test/permission-catalogue.test.js`, `src/constants/nav.js`, `database/seed.js` (only if roles need the new codes; follow how `HR.WAGE.ACCESS` is seeded)
- Test: `src/constants/test/permission-catalogue.test.js`, nav test if one exists

**Interfaces:**
- Produces: tables `payroll_periods(id, campus_id, organization_id, period_month CHAR(7), status ENUM('LOCKED','FINALISED'), started_by, started_at, finalised_by, finalised_at, job_state ENUM('QUEUED','RUNNING','DONE','FAILED'), employees_total, employees_done, job_error VARCHAR(500) NULL, cancel_requested TINYINT(1))` with `UNIQUE (organization_id, period_month)`; `payroll_period_events(id, period_id NULL, campus_id, organization_id, period_month, event ENUM('STARTED','CANCELLED','FINALISED','EXCLUDED','INCLUDED'), actor_id, reason VARCHAR(200) NULL, created_at)` append-only; `payroll_run_lines(id, period_id, employee_id, employment_id, days_in_period, paid_days, lop_days, gross DECIMAL(12,2), deductions DECIMAL(12,2), net DECIMAL(12,2), status ENUM('OK','EXCEPTION','EXCLUDED'), note VARCHAR(300) NULL, exclude_reason VARCHAR(200) NULL)` with `UNIQUE (period_id, employee_id)`; `payroll_run_line_items(id, run_line_id, pay_head_id, head_name, kind ENUM('EARNING','DEDUCTION'), amount DECIMAL(12,2))`. A row exists in `payroll_periods` **only while Locked or Finalised**; Open = no row.
- Permissions: `HR.PAYROLL.ACCESS` (open the menu), `PAYROLL.RUN` (start/cancel/exclude), `PAYROLL.FINALISE`; amounts reuse the existing `PAYROLL.VIEW`. (Deviation from design 4.6 which said `HR.PAYROLL.VIEW`: reuse the existing key so one switch governs salary visibility.)
- Nav: a "Payroll" group inside the HRM sidebar with item `{title: "Payroll generation", url: "/hr/payroll", icon: Wallet, access: "HR.PAYROLL.ACCESS"}`; remove `{title: "Payroll", icon: Wallet}` from `soon`.

- [ ] **Step 1: Write the failing tests** — in `permission-catalogue.test.js` assert the three codes exist, module `HR`/`PAYROLL`, and `SENSITIVE_PERMISSIONS` is unchanged except it still contains `PAYROLL.VIEW`; add a nav assertion that `/hr/payroll` appears once and "Payroll" is not in `soon`.
- [ ] **Step 2: Check** `npm run lint` shows no syntax errors (tests are not run).
- [ ] **Step 3: Write the migration** following `0083` header style (what/why, tables, "Not applied until the owner has seen it"). FKs to `campuses`, `organizations`, `employees`, `employments`, `employment_assignments` (no FK on `period_month`). Unique key names `uk_payroll_periods_org_month`.
- [ ] **Step 4: Add permission-catalogue entries and the nav change.**
- [ ] **Step 5: `npm run lint`.** Expected: clean.

---

### Task 2: Month rules and the period state machine (pure code)

**Files:**
- Create: `src/features/payroll/constants/payroll-constants.js`, `src/features/payroll/rules/month.js`, `rules/period-state.js`, `rules/proration.js`
- Test: `src/features/payroll/test/{month,period-state,proration}.test.js`

**Interfaces:**
- Produces: `FINALISE_ENABLED = false`, `CHUNK_SIZE = 100`; `monthBoundsOf(month: 'YYYY-MM') -> {month, first, last, days}` (reuse `monthBounds` from `attendance/rules/month-view.js`, do not re-implement); `isRunnableMonth(month, currentMonth) -> boolean` (month has ended; current and future refused); `nextStatus(current: null|'LOCKED'|'FINALISED', event: 'START'|'CANCEL'|'FINALISE') -> null|'LOCKED'|'FINALISED'` throwing `errors.conflict` on an illegal move; `prorate(amountText: string, paidDays: number, daysInMonth: number) -> string` (integer-cents, round half up to the rupee-cent boundary = whole rupee per design section 7), `sumCents(list: string[]) -> string`.

- [ ] **Step 1: Write failing tests** with these assertions: `isRunnableMonth('2026-10','2026-11') === true`, `('2026-11','2026-11') === false`; `nextStatus(null,'START')==='LOCKED'`, `nextStatus('LOCKED','CANCEL')===null`, `nextStatus('FINALISED','CANCEL')` throws, `nextStatus('LOCKED','START')` throws; `prorate('30000.00', 28, 30) === '28000.00'`, `prorate('10000.00', 10, 30) === '3333.00'` (whole-rupee round), `prorate('100.00', 0, 30) === '0.00'`; `sumCents(['0.10','0.20']) === '0.30'`.
- [ ] **Step 2: `npm run lint`.**
- [ ] **Step 3: Implement** the four files exactly to those signatures.
- [ ] **Step 4: `npm run lint`.**

---

### Task 3: Period repository, lock guard and start/cancel service

**Files:**
- Create: `repositories/payrollPeriodRepository.js`, `services/payrollLockGuard.js`, `services/payrollPeriodService.js`, `validations/payroll-validation.js`
- Test: `test/payroll-lock-guard.test.js`, `test/payroll-period-service.test.js`, `integration/payroll-period-repository.test.js`

**Interfaces:**
- Consumes: `withTransaction(fn)` (`src/lib/db/transaction.js`), `auditService.record`, `errors`, `monthBoundsOf`, `nextStatus`.
- Produces (repository, all take `conn = db`): `findPeriod(organizationId, month, conn) -> {id,status,jobState,...}|null`; `findPeriodForUpdate(organizationId, month, conn)`; `insertLocked({campusId, organizationId, month, startedBy}, conn) -> id`; `deleteOpenable(periodId, conn)` (deletes lines, items, then the period row); `anyLockedFor(organizationId, conn) -> period|null`.
- Produces (guard): `assertMonthOpen(conn, organizationId: number, date: 'YYYY-MM-DD') -> Promise<void>` throws `errors.conflict("Payroll for <Month YYYY> is running or closed. This cannot change.")` when a row exists for that organization and the date's month; `assertMonthOpenForEmployee(conn, employeeId, date)` resolves the employee's organization **on that date** from `employment_assignments` (open assignment with `effective_from <= date <= effective_to|null`), then calls the first.
- Produces (service): `payrollPeriodService.start(actor, {organizationId, month}) -> {periodId}`, `payrollPeriodService.cancel(actor, {organizationId, month, reason}) -> {periodId}`, `payrollPeriodService.finalise(actor, input)` which always throws `errors.validation("Finalise is available after the statutory deductions are built.")` while `FINALISE_ENABLED` is false.
- `start`: authorize `PAYROLL.RUN` within the organization's scope; refuse if `!isRunnableMonth`; open ONE transaction: `findPeriodForUpdate`, run the pre-check (Task 4) **inside the transaction**, refuse with the blocker list if any (nothing written), `insertLocked`, set `job_state='QUEUED'`, `payroll_period_events` STARTED, audit `payroll.period.started`. The second concurrent call hits `UNIQUE` / the row and gets `errors.conflict("A payroll run already exists for this month.")`.
- `cancel`: authorize `PAYROLL.RUN`; refuse unless `LOCKED`; set `cancel_requested=1`; if `job_state` is not `RUNNING`, `deleteOpenable` immediately in the same transaction; if `RUNNING` the job (Task 7) performs the delete at its next chunk boundary. Always write CANCELLED event (reason required, 3–200 chars) and audit.

- [ ] **Step 1: Write failing tests** (unit with a fake `conn`; integration against `chams_test`): guard throws for a locked month and passes for an open one and for another organization's locked month; guard for a date in the month after passes; `start` twice -> second throws conflict, one row; `start` with a blocker returns the list and inserts nothing; `start` for the current month refused; `cancel` of `FINALISED` throws; `finalise` always throws the message above; audit calls contain no `amount`.
- [ ] **Step 2: `npm run lint`.**
- [ ] **Step 3: Implement** repository, guard and service to the signatures above (zod schemas in `payroll-validation.js`: `{organizationId: positive int, month: /^\d{4}-\d{2}$/, reason: string 3-200}`).
- [ ] **Step 4: `npm run lint`.**

---

### Task 4: Pre-check

**Files:**
- Create: `repositories/payrollPrecheckRepository.js`, `services/payrollPrecheckService.js`
- Test: `test/payroll-precheck-service.test.js`, `integration/payroll-precheck-repository.test.js`

**Interfaces:**
- Produces: `payrollPrecheckService.run(conn, {organizationId, month}) -> {blockers: Array<{code, label, count, href}>, warnings: Array<{code,label,count,href}>}`. Codes: `PENDING_REGULARIZATIONS` (`attendance_regularizations` PENDING with `shift_date` in the month and `organization_id` = organization), `PENDING_ONE_HOUR` (`one_hour_permissions` PENDING), `PENDING_LEAVE` (`leave_applications` not yet decided, any day in the month), `ROSTER_UNPUBLISHED` (an active employee of the organization with no published roster period for the month), `OTHER_MONTH_LOCKED` (another LOCKED row for the organization). Warning: `NO_WAGE_LINES` (active employee with no pay line in force in the month). Hrefs point to the existing screens (`/hr/attendance-report`, `/hr/leave/applications`, `/hr/roster`, `/hr/wages`). `payrollPrecheckService.get(actor, input)` is the read-only version for the screen (authorize `HR.PAYROLL.ACCESS`).
- Builder: confirm the exact status values and table/column names of leave applications and roster periods by reading migrations `0074`, `0080`, `0083` before writing SQL. Counts use `COUNT(*)` with the month bounds; no unbounded row fetch.

- [ ] **Step 1: Write failing tests:** a month with one pending regularisation -> blocker `PENDING_REGULARIZATIONS` with `count 1`; clean month -> `blockers: []`; active employee without wage lines -> warning only (blockers empty); another organization's pending item is ignored.
- [ ] **Step 2: `npm run lint`.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: `npm run lint`.**

---

### Task 5: Wire the guard into every write path

**Files (modify; each gets one added call and one test):**
- Attendance requests: `src/features/attendance/**` services that submit / decide / cancel a regularisation or one-hour request (search `attendance_regularizations`, `one_hour_permissions`); the approval close handlers in `src/features/approval/services/closeHandlers.js` / `executionHandlers.js` for those kinds.
- Leave: `leaveApplicationService.submit`, `applyApproved`, `withdraw`, `cancel`, `onRequestClosed`; leave credit / opening-balance processing in `src/features/leave-balance/**`.
- Roster: `rosterService.save`, `publish`, `copyPreviousMonth`.
- Wages: `wageService.addLine`, `changeLine`, `endLine`, `voidLine`, `copyFromPreviousTerm` (every date the write touches: guard on `effectiveFrom` and, for end/change, the affected month(s)).
- Employment: the services that change joining/leaving date, organization or category (search `employment_assignments` writes).
- Test: one unit test per path in `src/features/payroll/test/payroll-guard-wiring.test.js` plus the existing service tests updated for the extra call.

**Interfaces:**
- Consumes: `assertMonthOpen`, `assertMonthOpenForEmployee` from Task 3. Call sites go **inside the existing transaction**, right after the record is locked and before the first write, using the data's date (shift date, leave day, roster date, effective date), not "today".
- Job rule (design section 8): scheduled / system writes (leave credit processing) catch the guard's conflict error, record "deferred" in their own result, and do not write. They never throw to the user.

- [ ] **Step 1: Write failing tests:** for each path, with a fake `conn` whose period lookup returns a LOCKED row, the call rejects with the "Payroll for ... is running or closed" message and no write method is called; with no row the call proceeds as before.
- [ ] **Step 2: Find every write path:** `grep` the repo for the tables above and for `INSERT INTO`/`UPDATE` on them; list any path not named here in the plan checklist and add it. **Report the final list to the owner.**
- [ ] **Step 3: Add the guard calls.**
- [ ] **Step 4: `npm run lint`.**

---

### Task 6: Calculation

**Files:**
- Create: `services/payrollCalcService.js`, `repositories/payrollRunRepository.js`
- Test: `test/payroll-calc-service.test.js`, `integration/payroll-run-repository.test.js`

**Interfaces:**
- Consumes: `attendanceMonthReader` (`resolveMonth`, `daysWithin`, the day result functions it exports — read the file and reuse its per-employee month result, do not re-derive day rules), `wageRepository.listLines(employeeId)`, `proration.prorate`, `sumCents`.
- Produces: `payrollCalcService.calculateEmployee({employee, month, organizationId}) -> {line, items}` where `line = {employeeId, employmentId, daysInPeriod, paidDays, lopDays, gross, deductions, net, status: 'OK'|'EXCEPTION', note|null}` and `items = [{payHeadId, headName, kind, amount}]`. Rules: only days inside the employment and inside this organization count; Fixed earning heads = `prorate(amount, paidDays, daysInPeriod)`; Variable heads as entered; Deduction heads as entered (not prorated); `net = gross - deductions`; negative net or missing attendance result -> `status 'EXCEPTION'` with a plain note, amounts still stored. `payrollRunRepository`: `insertLine(line, conn) -> id`, `insertItems(runLineId, items, conn)`, `listEmployeesForOrg({organizationId, month, afterEmployeeId, limit}, conn)` (keyset pagination; employees with an assignment in the organization overlapping the month), `countEmployeesForOrg`, `deleteLinesOfPeriod(periodId, conn)`, `listLinesPage(periodId, {page, pageSize}, conn)`, `setExcluded(lineId, reason|null, conn)`, `summary(periodId, conn)` (counts, totals as strings).

- [ ] **Step 1: Write failing tests:** 30-day month, basic `30000.00`, 2 LOP days -> `gross '28000.00'`, deduction `1500.00` -> `net '26500.00'`; joined on day 11 -> `daysInPeriod` 30, `paidDays` 20 (days in employment only); transfer out on day 16 -> only 15 days counted for the first organization; net below zero -> `status 'EXCEPTION'`; no pay lines -> gross `'0.00'` with `status 'EXCEPTION'`, note "No pay lines in force".
- [ ] **Step 2: `npm run lint`.**
- [ ] **Step 3: Implement** calc service and repository.
- [ ] **Step 4: `npm run lint`.**

---

### Task 7: Background job and worker

**Files:**
- Create: `services/payrollRunJob.js`, `worker/payroll-worker.js`
- Modify: `package.json` (script `"payroll:worker"` — **ask the owner first**), `doc/plan/runbook-hr-worker.md` sibling note in a new `doc/plan/runbook-payroll-worker.md`
- Test: `test/payroll-run-job.test.js`, `integration/payroll-run-job.test.js`

**Interfaces:**
- Produces: `payrollRunJob.runNext(now?) -> Promise<{ran: boolean}>`: claims one period with `job_state IN ('QUEUED','RUNNING')` by setting `RUNNING` under `FOR UPDATE SKIP LOCKED`; processes **one chunk** (`CHUNK_SIZE` employees after the highest `employee_id` already in `payroll_run_lines` for the period) in one short transaction per chunk, updating `employees_done`; before each chunk it re-reads `cancel_requested` — if set, it `deleteOpenable` and stops; when no employees remain, `job_state='DONE'`. A chunk error marks `FAILED` with `job_error` (no secrets); the period stays `LOCKED` so HR can Cancel. Resume = the keyset above (no double calculation: `UNIQUE (period_id, employee_id)` makes a repeated insert a no-op).
- `worker/payroll-worker.js`: same shape as `hr-worker.js` (named `GET_LOCK` single instance, `node-cron` every 10 seconds calling `runNext` until it returns `{ran:false}`, heartbeat in `app_settings`). Mark an interrupted `RUNNING` period back to `QUEUED` at start-up.

- [ ] **Step 1: Write failing tests:** 250 employees -> three chunks, `employees_done` 100/200/250, then `DONE`; cancel requested after chunk one -> period row and all lines gone after chunk two's start check; a second worker tick on a `RUNNING` row claimed elsewhere does nothing; restart with 100 lines present continues at 101 and ends with 250 lines (not 350); a failing chunk -> `FAILED`, period still `LOCKED`.
- [ ] **Step 2: `npm run lint`.**
- [ ] **Step 3: Implement the job and the worker.**
- [ ] **Step 4: `npm run lint`.**

---

### Task 8: Review service, exclusions and actions

**Files:**
- Create: `services/payrollReviewService.js`, `actions/payroll-actions.js`
- Test: `test/payroll-review-service.test.js`

**Interfaces:**
- Produces: `payrollReviewService.getState(actor, {organizationId, month}) -> {status: 'OPEN'|'LOCKED'|'FINALISED', jobState, progress:{done,total}, precheck:{blockers,warnings}, canRun, canCancel, finaliseEnabled:false, runs: past periods (month, status)}` (no amounts); `payrollReviewService.listLines(actor, {organizationId, month, page, pageSize<=100}) -> {restricted:true}` without both keys, else a page of lines with amounts as strings plus `summary` — one `SENSITIVE_READ` audit row (`fields: ["salary"]`) per call; `exclude(actor, {lineId, reason})` / `include(actor, {lineId})` only while `LOCKED` and `PAYROLL.RUN`, writing an EXCLUDED/INCLUDED event (reason 3–200 chars, no amount in audit).
- Actions (all `runAction`, one service call, `revalidatePath("/hr/payroll")`): `startRunAction(input)`, `cancelRunAction(input)`, `excludeLineAction(input)`, `includeLineAction(input)`, `finaliseRunAction(input)` (returns the service's refusal).

- [ ] **Step 1: Write failing tests:** actor without `PAYROLL.VIEW` or the sensitive switch -> `{restricted:true}` and no repository read; with both keys -> one audit row; page size above 100 clamped; exclude on a `FINALISED` period refused; `getState` never contains an amount.
- [ ] **Step 2: `npm run lint`.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: `npm run lint`.**

---

### Task 9: The Payroll generation screen

**Files:**
- Create: `src/app/(portal)/(hr)/hr/payroll/{page.js,loading.js}`, `pages/payroll-generation-page.js`, `components/{payroll-month-picker.jsx, payroll-precheck-panel.jsx, payroll-run-status.jsx, payroll-review-table.jsx, payroll-summary-strip.jsx, start-run-dialog.jsx, cancel-run-dialog.jsx, exclude-line-dialog.jsx}`
- Test: `test/payroll-precheck-panel.test.jsx`, `test/payroll-run-status.test.jsx`, `test/payroll-review-table.test.jsx`, `e2e/hr-payroll.spec.js` (written, not run)

**Interfaces:**
- Consumes: `payrollReviewService.getState/listLines` (server component reads), the actions from Task 8.
- Behaviour: organization select (only organizations in the actor's scope) + month select (ended months only); **Open** state shows the pre-check panel (blockers with counts and links, warnings) and a "Start run" button disabled while any blocker exists; **Locked** state shows "Calculating n of N" (polling `router.refresh()` every 5 seconds while `jobState` is `QUEUED|RUNNING`), then the review table (Emp No, name, paid / LOP days, gross, deductions, net, status badge, Exclude action), a summary strip, **Cancel run** (reason dialog) and a **Finalise** button that is disabled with the tooltip "Available after statutory deductions are built". Past runs list below. Strict shadcn (Table, Badge, Dialog, Select, Field). Amounts only render when `restricted` is false; otherwise "Amounts hidden - you need Payroll view access".

- [ ] **Step 1: Write failing tests:** panel renders each blocker with count and link and disables Start when `blockers.length > 0`; status component shows "Calculating 100 of 250"; review table shows Emp No and never an Emp ID; Finalise button is disabled; restricted state shows no amounts.
- [ ] **Step 2: `npm run lint`.**
- [ ] **Step 3: Implement the page and components.**
- [ ] **Step 4: `npm run lint`, then `NODE_ENV=production npm run build`.** Expected: both clean.

---

### Task 10: Docs and release notes

**Files:**
- Modify: `Version.MD` (new `## [x.y.z] ... (build N)` heading above the newest, Keep a Changelog), `doc/plan/phase-1-platform-foundation.md` (checklist item under M6 for payroll slice 1), `doc/plan/open-questions.md` (Q2: partly answered — TDS deferred, owner supplies PF/ESI/PT/LWF rates; note P2 rounding assumption), `CLAUDE.md` only if the owner asks.
- Create: `doc/plan/runbook-payroll-worker.md`.

- [ ] **Step 1: Update the files above;** list the unapplied migration `0084`, the new rights to seed, the worker script, and the commands for the owner to run (`npm run db:migrate`, `npm run db:seed`, `npm test`, `npm run test:integration`).
- [ ] **Step 2: Final `npm run lint` and `NODE_ENV=production npm run build`.**

## Self-review (spec coverage)

- 4.1 states, only-one-locked, runnable month -> Tasks 2, 3. 4.2 pre-check -> Task 4. 4.3 freeze/snapshot -> Tasks 3, 6, 7. 4.4 guard -> Tasks 3, 5. 4.5 calculation (no statutory) -> Task 6. 4.6 screens/rights -> Tasks 1, 8, 9. 4.7 data -> Task 1. Section 8 calls (date-of-data, cancel discards, transfers, deferred system jobs) -> Tasks 3, 5, 6. Section 9 answers (Finalise off, exclusions, background job) -> Tasks 3, 7, 8, 9.
- Not in this slice (by design): statutory settings and calculation (slices 2–3), "first payroll month" setting and "previous month finalised" rule (needs Finalise; added with slice 3), rounding setting (fixed to whole rupee until P2 is decided).
- Types checked: `assertMonthOpen(conn, organizationId, date)`, `period_month CHAR(7)`, `payrollRunJob.runNext`, `CHUNK_SIZE`, `FINALISE_ENABLED` are used with one spelling throughout.
