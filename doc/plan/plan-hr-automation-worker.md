# HR Automation Worker Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> **Repo overrides (CLAUDE.md beat the generic workflow):** the user commits manually, so there are **no `git add` / `git commit` steps**. Tests are **written but not run** until the user approves; every "run" step says which command to hand to the user. The gates you run yourself are `npm run lint` and `NODE_ENV=production npx next build --webpack`. **Migrations are written but never applied by you**; show each to the user and wait. Plans live in `doc/plan/`. Touching **authorization code is not part of this plan** — the worker calls the engine services that already skip permission checks.

**Goal:** A separate daily worker that (1) carries out renewals a person approved ahead of time, (2) auto-confirms probation that HR left unattended, and (3) auto-closes Trainee and NATS terms — each behind its own switch, all off by default.

**Architecture:** `worker/hr-worker.js` (a copy of the BIS worker's shape: one instance via a MySQL named lock, `node-cron`, a heartbeat) runs `runHrDaily()` once per day. The job calls the existing owners (`employmentService.issueNextTerm`, `employmentService.endEmployment`, a new `probationService.autoConfirm`) per row, each in its own transaction, as a **System** actor (`{ id: null, activeCampusId }`). Scheduled renewals live in a new table owned by one new service. A small Node module-resolution hook lets the worker import the services unchanged.

**Tech Stack:** Node 24, `node-cron` (already installed), `mysql2/promise`, Next.js 16 (JavaScript), shadcn/ui, zod, vitest, Playwright. **No new npm package.**

**Spec:** [`design-hr-automation.md`](./design-hr-automation.md) (approved 2026-11-22, with its "Answers from the builder check" and "Decided by the product owner" sections). Pattern: `worker/bis-worker.js`, `src/features/bis/services/etlScheduler.js`.

## Global Constraints

- **Three switches, all off by default:** `hr.auto_renew_enabled`, `hr.probation_auto_confirm_enabled`, `hr.auto_close_trainee_enabled`; numbers `hr.probation_auto_confirm_days` (default **7**, range 0–60) and `hr.worker_time` (default **`00:30`**, hospital time Asia/Kolkata). Changed only on the HR policy page (`HR.POLICY.EDIT`).
- **No renewal without a prior human approval.** The worker only executes `employee_scheduled_terms` rows a person created. A Contract past its end date with no approved row is **left open and flagged overdue — never closed by the worker** (owner decision A, 2026-11-22). Only **Trainee** and **NATS** terms are closed automatically.
- Scheduled start date rules = the button's rules: after the current term started and **no later than the day after it ends** (no gap). `CONVERT` = Contract → Permanent only; Trainee/NATS → Contract is never scheduled.
- **Probation auto-confirm:** unconfirmed probation of an ACTIVE term where `today > endsOn + hr.probation_auto_confirm_days` **and `final_review_done_on` is empty**; `confirmed_on = endsOn`, `auto_confirmed = 1`. A recorded final review without confirmation is never auto-confirmed. An extension moves `endsOn`, so the clock restarts.
- **Trainee/NATS auto-close:** ACTIVE term, stage `TRAINEE`/`NATS`, `term_end` not NULL and `< today` → `employmentService.endEmployment` with `leftOn = term_end`, reason `COMPLETED`.
- Dates are compared in Asia/Kolkata (`campusToday()`). A scheduled row due **more than 30 days ago** is set to `FAILED` ("not run in time") instead of executing late; otherwise it executes with its **stored** start date. A term that is no longer ACTIVE → row `CANCELLED`; any other refusal → `FAILED` with the reason; **never retried automatically**.
- Manual renewal or "mark as left" cancels a PENDING row for that term **in the same transaction** ("done by hand").
- Every automatic action writes an audit row (actor NULL = System) in the same transaction; no free text or sensitive values in audit rows. One failing row never stops the others. Rows are never deleted.
- Rule 5/6/7 of CLAUDE.md apply; reuse `sequenceService`, `auditService`, `withTransaction`. Schema change approved in the design; the migration is still shown before applying. Tests written, not run. UI: shadcn only (`Switch`, `Field`, `Dialog`), light/dark, mobile.

## Review Focus

1. **Worker started twice / minute tick twice / restart mid-day:** exactly one daily run per day (`job_runs` unique key + named lock); a second process exits. → Task 5, 6.
2. **Worker down for days, then up:** it runs once on return; scheduled rows execute with their stored date; rows older than 30 days fail with a clear reason; Trainee/NATS closed with the right `leftOn`. → Task 5.
3. **A scheduled term was ended or renewed by hand:** the row is cancelled in that transaction and the worker never issues a second Emp No. → Task 4.
4. **Probation boundaries:** not confirmed at `endsOn + 7`, confirmed at `endsOn + 8`; an extension recorded on day 6 pushes everything out; a final review recorded blocks it; a NULL `term_end` is skipped. → Task 5.
5. **One bad row among many** (category deactivated, post-retirement cap reached, person has no placement): that row is `FAILED` with a reason, the others complete, the run is recorded `PARTIAL`. → Task 5.

## File Structure

```
worker/register.mjs, worker/loader.mjs          module-resolution hook (alias "@/", server-only, request-context stand-ins)
worker/hr-worker.js                              the process (lock, cron, heartbeat, daily trigger)
database/migrations/0047_create_hr_automation.sql
src/features/employee/repositories/scheduledTermRepository.js, jobRunRepository.js
src/features/employee/services/scheduledTermService.js   owner of employee_scheduled_terms
src/features/employee/services/hrDailyJob.js             runHrDaily(), the three actions
src/features/employee/components/scheduled-term-label.jsx
doc/plan/runbook-hr-worker.md
```
Modified: `employmentService.js` (extract `assertNextTermAllowed`, cancel pending rows), `probationService.js` + `probationRepository.js` (`autoConfirm`), `hrPolicyService.js` + `hr-policy-validation.js` + `hr-policy-form.jsx` (switches), `employeeService.js` + `employeeRepository.js` (renewals list shows scheduled rows), `issue-term-dialog.jsx`, `renewals-page.js`, `probation-panel.jsx`, `package.json` (script `hr:worker`), `database/seed.js` only if a default is needed there, `.env.example` only if a new variable appears (none planned).

---

### Task 1: Let the worker import the services (the module hook)

The services use `import "server-only"`, the `@/` alias and `next/headers` (via `getRequestContext`); plain `node` cannot load them. A resolution hook solves it **without touching application or authorization code**.

**Files:** Create `worker/register.mjs`, `worker/loader.mjs`, `worker/stubs/request-context.js`; Test `src/features/employee/test/worker-loader.test.js`.

**Interfaces — Produces:** `node --import ./worker/register.mjs <script>` makes these work in `<script>`: `import "@/…"` (maps to `src/…`, tries `.js`, `.jsx`, `/index.js`), `import "server-only"` (empty module), and `@/lib/auth/request-context` → the stub exporting `getRequestContext(): Promise<{ ip: "system", userAgent: "hr-worker" }>`. Nothing else is rewritten; the web app and tests are unaffected.

- [x] **Step 1: Write the test (do not run)** — spawn `node --import ./worker/register.mjs --input-type=module -e "…"` that imports `@/features/employee/services/employmentService` and `@/lib/auth/request-context`; assert exit code 0, that `employmentService.issueEmpNo` is a function, and that `getRequestContext()` resolves to `{ ip: "system", userAgent: "hr-worker" }`.
- [x] **Step 2: Implement** using `module.register()` with `resolve`/`load` hooks; resolve `@/x` by probing the file system; stub `server-only` with `export {}`.
- [x] **Step 3: Verify** `npm run lint`; hand the user `npx vitest run src/features/employee/test/worker-loader.test.js`. **If the import still fails** (a service pulls another Next-only module), report which module and stop — do not edit application code to work around it.

---

### Task 2: Migration 0047 — scheduled renewals, job runs, settings

**Files:** Create `database/migrations/0047_create_hr_automation.sql`; Test `src/features/employee/integration/hr-automation-schema.test.js`.

**Interfaces — Produces:**
- `employee_scheduled_terms(id, campus_id, employee_id FK, action ENUM('RENEW','CONVERT'), category_id FK, term_start DATE, status ENUM('PENDING','DONE','CANCELLED','FAILED') DEFAULT 'PENDING', approved_by, approved_at DATETIME(3), executed_at NULL, result_employee_id FK NULL, reason VARCHAR(200) NULL, cancelled_by NULL, cancelled_at NULL, created_at, updated_at, created_by, updated_by)`; generated column `pending_employee_id = IF(status='PENDING', employee_id, NULL)` with `UNIQUE uk_scheduled_terms_one_pending` (at most one PENDING per term); `CHECK` that `DONE` has `result_employee_id`, `FAILED`/`CANCELLED` have `reason`; index `(status, term_start)`.
- `employee_probations.auto_confirmed TINYINT(1) NOT NULL DEFAULT 0`.
- `job_runs(id, job_name VARCHAR(60), run_date DATE, started_at, finished_at NULL, status ENUM('RUNNING','OK','PARTIAL','FAILED'), summary JSON NULL, error_message VARCHAR(500) NULL)`, `UNIQUE (job_name, run_date)`.
- `app_settings` defaults (`INSERT IGNORE`): `hr.auto_renew_enabled=0`, `hr.probation_auto_confirm_enabled=0`, `hr.probation_auto_confirm_days=7`, `hr.auto_close_trainee_enabled=0`, `hr.worker_time=00:30`.

- [x] **Step 1: Write the integration test (do not run)** — a second PENDING row for the same term fails with `ER_DUP_ENTRY` while a DONE + PENDING pair succeeds; `DONE` without `result_employee_id` fails; `CANCELLED` without a reason fails; `(job_name, run_date)` is unique; `auto_confirmed` defaults to 0; the five settings exist with the values above.
- [x] **Step 2: Write the migration** (header comment per the standard; copy the layout of `0044`).
- [ ] **Step 3: GATE — show the migration to the user and wait.** It adds only new tables/columns/rows (nothing existing is rewritten), so a rehearsal on a copy is optional; still ask for a backup. Then tell them `npm run db:migrate` (not run by me). `npm run lint`.

---

### Task 3: Policy settings — the switches

**Files:** Modify `src/features/hr-policy/{validations/hr-policy-validation.js, services/hrPolicyService.js, components/hr-policy-form.jsx}` and `test/hr-policy-{validation,service,form}.test.*`.

**Interfaces — Produces:** `getPolicy()`/`get()`/`save()` additionally carry `autoRenewEnabled: boolean`, `probationAutoConfirmEnabled: boolean`, `probationAutoConfirmDays: number (0–60, default 7)`, `autoCloseTraineeEnabled: boolean`, `workerTime: "HH:MM"` (24 h, default `"00:30"`); stored as `"1"/"0"` and the text. Missing or invalid stored values fall back to the defaults (**switches default to off**). `save` audits changed keys once, as today. The form shows the four `Switch` fields and the two number/time fields in a second card "Automatic actions", each with a one-line plain explanation; read-only without the Edit right.

- [x] **Step 1: Write/extend tests (do not run):** validation ranges (days 0 and 60 accepted, 61 and −1 refused, `"24:00"`/`"7:5"` refused as a time); `getPolicy` returns all switches off for a database without the keys; `save` writes only changed keys and one audit row; the form toggles a switch and submits real booleans; the existing five-field tests still pass.
- [x] **Step 2: Implement.**
- [x] **Step 3: Verify** `npm run lint`; hand the user `npx vitest run src/features/hr-policy`.

---

### Task 4: Scheduled renewals — the table's owner, and the manual-path hooks

**Files:** Create `src/features/employee/repositories/scheduledTermRepository.js`, `src/features/employee/services/scheduledTermService.js`, `actions` entries in `employee-actions.js` (`scheduleNextTermAction`, `cancelScheduledTermAction`); Modify `employmentService.js`; Test `test/scheduled-term-service.test.js`, `test/employment-service.test.js` (extend), `integration/scheduled-term.test.js`.

**Interfaces — Produces:**
- `employmentService.assertNextTermAllowed(conn, actor, { employeeId, action, categoryId, termStart }): Promise<term>` — the checks now inside `issueNextTerm` before it changes anything (term exists in the campus and is ACTIVE, action allowed for the stage, category active and of the target stage, `termStart` after the current start and not later than `term_end + 1`, an open placement exists), **extracted with no change in behaviour**; `issueNextTerm` calls it, so every existing test keeps passing.
- `scheduledTermService.schedule(actor, employeeId, { action, categoryId, termStart }): Promise<{ id }>` — `HR.RENEWAL.EDIT` + `scopeAllows` for the term's organization/department; needs `hr.auto_renew_enabled` (else `errors.validation("Automatic renewal is switched off in the policy settings.")`); `termStart` must be **after today** (a start today or earlier is done now through `employeeService.issueNextTerm`, as before); runs `assertNextTermAllowed`; inserts a PENDING row with `approved_by`/`approved_at`; a second PENDING row for the term → `errors.conflict("A renewal is already scheduled for this term.")`; one audit event `SCHEDULED_TERM_CREATED`.
- `scheduledTermService.cancel(actor, id)` — same right and scope; only PENDING; sets `CANCELLED`, `cancelled_by/at`, reason `"Cancelled by HR"`; audit `SCHEDULED_TERM_CANCELLED`.
- `scheduledTermService.listForTerms(actor, employeeIds): Map<employeeId, { id, action, termStart, status, reason, approvedByName }>` — the latest PENDING or FAILED row per term, for the Renewals page.
- `scheduledTermRepository`: `insert`, `getForUpdate(id, conn)`, `cancelPendingForTerm(employeeId, reason, conn): Promise<number>`, `listDue(today, campusId, conn)`, `markDone`, `markFailed`, `markCancelled`, `latestForTerms(ids)`.
- `employmentService.issueNextTerm` and `endEmployment` call `scheduledTermRepository.cancelPendingForTerm(employeeId, "Done by hand", conn)` inside their transaction (Review Focus 3).

- [x] **Step 1: Write tests (do not run):** service — `authorizationCases` for `schedule` and `cancel` (`HR.RENEWAL.EDIT`, scoped: right scope allowed, other organization refused); refused when the switch is off, when `termStart` is today or earlier, when it leaves a gap, with the wrong category stage, for a Permanent or Trainee term; a duplicate PENDING row → conflict; cancel only PENDING; one audit each; `assertNextTermAllowed` refuses exactly what `issueNextTerm` refused before (keep the existing refusal tests green); `issueNextTerm` and `endEmployment` cancel a PENDING row in the same transaction (mock the repository and assert the call, with the transaction); integration — schedule, then `issueNextTerm` by hand leaves the row `CANCELLED` and creates **one** new term only.
- [x] **Step 2: Implement.**
- [x] **Step 3: Verify** `npm run lint`; hand the user `npx vitest run src/features/employee` and the integration command.

---

### Task 5: The daily job — the three actions

**Files:** Create `src/features/employee/services/hrDailyJob.js`, `src/features/employee/repositories/jobRunRepository.js`; Modify `probationService.js`, `probationRepository.js`, `scheduledTermRepository.js`, `employmentRepository.js`; Test `test/hr-daily-job.test.js`, `test/probation-service.test.js` (extend), `integration/hr-daily-job.test.js`.

**Interfaces — Produces:**
- `probationService.autoConfirm(conn, actor, { employeeId, confirmedOn }): Promise<boolean>` — **no permission check** (worker-only, like `employmentService`); locks the probation row; returns `false` and does nothing if already confirmed, not ACTIVE, or a final review exists; otherwise sets `confirmed_on`, `auto_confirmed = 1` and writes one audit event `UPDATE` "Employee <no> auto-confirmed after probation".
- `jobRunRepository.claimRun(jobName, runDate, conn): Promise<number | null>` — `INSERT` into `job_runs`; `null` when the unique key says it already exists (so a second tick or process does nothing); `finishRun(id, { status, summary, errorMessage })`.
- `hrDailyJob.runHrDaily({ now = new Date() } = {}): Promise<{ ran: boolean, summary }>` — for each campus: reads `hrPolicyService.getPolicy()`; runs, in this order and each only when its switch is on, `runScheduledRenewals`, `runProbationAutoConfirm`, `runTraineeAutoClose`; each processes rows **one transaction per row**, catches that row's error and records it; the run status is `OK`, `PARTIAL` (some rows failed) or `FAILED` (an unexpected error). `summary` = `{ renewalsDone, renewalsFailed, renewalsCancelled, confirmed, closed, skippedNoEnd }`. `runHrDaily` is a no-op when `claimRun` returns `null`.
- Row rules are exactly the Global Constraints (30-day stale rule, `endsOn + days`, `term_end < today`, System actor `{ id: null, activeCampusId }`, a term not ACTIVE → `CANCELLED`).
- Repository additions: `scheduledTermRepository.listDue(today, campusId)`, `probationRepository.listAutoConfirmCandidates(campusId, cutoffDays, today)`, `employmentRepository.listExpiredTraineeTerms(campusId, today)` — all bounded (`LIMIT 500`; the next day's run takes the rest).

- [x] **Step 1: Write tests (do not run):** unit (mocked repositories/services) — each switch off → that action does nothing and its rows are untouched; the five Review Focus cases with exact boundaries (`endsOn + 7` not confirmed, `+ 8` confirmed; an extension on day 6; a final review blocks; `term_end` NULL skipped; a row due 31 days ago `FAILED` "not run in time", 30 days ago executed with its stored date); a refusal from `issueNextTerm` → row `FAILED` with the message and the loop continues; a non-ACTIVE term → `CANCELLED`; status `PARTIAL`; a second `runHrDaily` the same day is a no-op; one audit event per action; integration (real MySQL, System actor) — a scheduled renewal executes (old term CLOSED, new term ACTIVE with a new Emp No, same Emp ID, row `DONE`), a Contract past its end with no row is **untouched**, a Trainee term ends with `left_on = term_end` and the employment ends `COMPLETED`, probation auto-confirm sets `auto_confirmed`, and two concurrent `runHrDaily` calls produce one run.
- [x] **Step 2: Implement** `autoConfirm`, the repositories and `runHrDaily` (plain loops; dates through `termRules` helpers `addDays`, `daysBetween`, `campusToday`).
- [x] **Step 3: Verify** `npm run lint`; hand the user `npx vitest run src/features/employee` and `npm run test:integration`.

---

### Task 6: The worker process and its runbook

**Files:** Create `worker/hr-worker.js`, `src/features/employee/services/hrWorkerSchedule.js` (pure), `doc/plan/runbook-hr-worker.md`; Modify `package.json` (`"hr:worker": "node --import ./worker/register.mjs worker/hr-worker.js"`); Test `test/hr-worker-schedule.test.js`.

**Interfaces — Produces:** `isDailyRunDue({ now, workerTime, lastRunDate }): boolean` — true when the hospital-time clock has passed `workerTime` and `lastRunDate` is not today (so a worker back after downtime runs at once, once). The process: takes `GET_LOCK('chams_hr_worker', 0)` on a dedicated connection and exits with a message if another copy runs; a minute `node-cron` tick (timezone Asia/Kolkata) writes `app_settings.hr_worker_heartbeat_at` and calls `runHrDaily()` when due; logs every action with a timestamp; marks interrupted RUNNING `job_runs` as `FAILED` on start; shuts down cleanly on SIGINT/SIGTERM (waits for a running job, releases the lock, ends the pool). The runbook explains starting it (`npm run hr:worker`), keeping it running (Windows service / pm2, as for `bis:worker`), what the log lines mean, how to stop it, and that the switches in the policy settings decide what it does.

- [x] **Step 1: Write tests (do not run):** `isDailyRunDue` — before the time false, after true, already ran today false, ran yesterday true, a custom time (`"06:00"`), the date taken in Asia/Kolkata near midnight UTC.
- [x] **Step 2: Implement** the pure helper, the process (reuse the BIS worker's structure) and the runbook.
- [x] **Step 3: Verify** `npm run lint`; hand the user `npx vitest run src/features/employee/test/hr-worker-schedule.test.js` and the manual check: `npm run hr:worker` starts, a second one exits, the heartbeat row appears in `app_settings`. **Do not start the worker yourself against the real database.**

---

### Task 7: Screens

**Files:** Create `src/features/employee/components/scheduled-term-label.jsx`; Modify `issue-term-dialog.jsx`, `pages/renewals-page.js`, `components/probation-panel.jsx`, `employeeService.js` (`listRenewals` adds `scheduled`), `src/features/hr-policy/pages/hr-policy-page.js` (worker status line), `employee-actions.js`; Test `test/issue-term-dialog.test.jsx`, `test/scheduled-term-label.test.jsx`, `test/probation-panel.test.jsx`, `test/renewals-service.test.js` (extend), `e2e/renewals.spec.js` (extend).

**Interfaces — Produces:**
- The next-term dialog shows **"Do it on the start date automatically"** (a shadcn `Checkbox`) only when auto-renew is on **and** the chosen start is after today; ticking it calls `scheduleNextTermAction`, otherwise `issueNextTermAction` as today. The Renewals list rows carry `scheduled` (from `scheduledTermService.listForTerms`); `ScheduledTermLabel` shows "Scheduled for <date>" with a **Cancel** button (needs the edit right) or a red "Failed: <reason>" line.
- The probation card shows "Auto-confirmed on <date> (no review recorded)" when `auto_confirmed = 1`.
- The policy page shows "HR worker: running / last seen <time> / not running" from the heartbeat setting, and the last `job_runs` summary (`hrPolicyService.getWorkerStatus(actor)`, `HR.POLICY.VIEW`).

- [x] **Step 1: Write tests (do not run):** dialog — option hidden when auto-renew is off or the start is today; ticking calls the schedule action with the same fields; label — scheduled, cancel hidden without the right, failed shows the reason; probation panel — the auto-confirmed line; renewals service — `scheduled` attached per row; e2e — switch auto-renew on in the policy page, schedule a renewal for a future date, see "Scheduled", cancel it, schedule again.
- [x] **Step 2: Implement.**
- [x] **Step 3: Verify** `npm run lint` and `NODE_ENV=production npx next build --webpack`; hand the user the vitest and e2e commands.

---

### Task 8: Close-out and review

- [x] **Step 1:** `Version.MD` entry (feat(hr): automatic actions — scheduled renewals, probation auto-confirm, trainee/NATS auto-close; separate `hr:worker`; migration `0047`; all switches off by default) and `doc/plan/phase-1-platform-foundation.md` (one line under M6); tick this plan's boxes; record pending items (migration gate, tests not run, worker not yet started on the server, switches off).
- [x] **Step 2:** `npm run lint`, `NODE_ENV=production npx next build --webpack`; hand the user `npm test`, `npm run test:integration`, `npx playwright test e2e/renewals.spec.js`.
- [x] **Step 3:** Ask for an independent review of the whole change (`/code-review`) before the worker is switched on in production.
