# Design — HR automation worker: scheduled renewals, probation auto-confirm, trainee/NATS auto-close

Status: **draft for approval** · 2026-11-22 · Nothing is built until this is approved. Builds on Wave 2
([`plan-hrm-wave2-employment-and-numbering.md`](./plan-hrm-wave2-employment-and-numbering.md), applied 2026-11-21).
Chosen by the product owner on 2026-11-22: a **separate daily worker like the BIS worker**; a **table of scheduled renewals**
(not the M3 approval engine, not a bare date column).

## Intent and why

HR must not have to act on the exact day a term, probation or training ends. Three things should happen on their own, each behind its
own switch in the HR policy settings (all **off** until HR turns them on):

1. **Contracts.** A person still **approves ahead of time**; the system carries it out on the date. HR approves on 10 May for 1 June
   (or any date HR picks inside the allowed range); on that date the old term closes and the next term is issued with a new Emp No.
   **No approval = no renewal** (HR Policy Draft 2: no automatic extension — this design keeps that rule). The contract is **not closed by the
   system**: it stays ACTIVE and flagged overdue on the Renewals page until a person renews it or marks the employee as left (owner decision 2026-11-22).
2. **Probation.** If HR has recorded neither a final review nor an extension within a set number of days after the probation end
   date, the system confirms the employee so the person simply continues.
3. **Trainee and NATS.** At the end of the term the system closes it. Nobody "moves on" from these terms; HR may later engage the
   person as Contract through the add form (same Emp ID if within the 30-day gap, as today).

## Goals

- One small worker process that does the three actions once a day, safely (never twice, never half-done), catching up after downtime.
- A person remains the approver for every renewal/conversion; automation only executes it on the date.
- Every automatic action is audited as **System** and visible to HR (a label on the record, a list of failures).
- No change to the manual paths: the Renewals button, probation card and "mark as left" keep working exactly as now.

## Non-goals / anti-goals

- **No renewal without a prior human approval.** Switching on "auto renew" never renews a contract nobody approved.
- Not in this work: notifications/e-mail to HR (no notification engine yet — M3b), the HR task module, the approval engine,
  payroll or attendance effects of a new Emp No.
- No Redis, queue or new npm package (`node-cron` is already installed).
- An automatic action must never write sensitive values to the audit trail (same rule as every audit row).

## Constraints (from the repository)

- CLAUDE.md rules 2, 5, 6, 7: one owner service per engine (`employmentService` / `probationService` own the changes), multi-step
  writes in one `withTransaction`, audit in the same transaction, append-only history.
- Schema changes need approval; each migration is shown before it is applied.
- The BIS worker is the pattern: separate process, single instance via a named MySQL lock, `node-cron`, heartbeat in `app_settings`,
  plain modules (no `@/` alias) so `worker/` can import them.
- `audit_events.actor_user_id` and `created_by/updated_by` are nullable, so a System action has `actor.id = null`.
- Tests are written, not run, until approved.

## Approaches considered

- **Where "approved ahead of time" lives.** (1) **A small table of scheduled renewals — chosen.** HR can cancel before the date; each row is
  audited and shows on the Renewals page. (2) The M3 approval engine — heavier, already deferred. (3) Only a start-date column on the
  term — cannot be cancelled or audited properly. Dropped.
- **Where the worker runs.** A separate process like BIS — **chosen by the owner**. In-process cron inside the web app was rejected: it
  stops when nobody is using the site and can run twice with two instances.

## Design

### Worker
`worker/hr-worker.js`, run with `npm run hr:worker` (Windows service / pm2, like `bis:worker`). Holds the MySQL lock
`chams_hr_worker`; a second copy exits. A minute tick records a heartbeat (`app_settings.hr_worker_heartbeat_at`) and, once the
configured time of day has passed (`hr.worker_time`, default `00:30`, hospital time Asia/Kolkata), runs the **daily job once for
today** — recorded in `job_runs` (unique per job + day), so restarts and double ticks do nothing. After downtime it runs as soon as
it is back. The three actions are individually idempotent (each re-reads the row under a lock and skips anything already done), so a
crash half way is repaired by the next run. One failing employee never stops the others.

### The three actions (the actor is "System": `actor = { id: null, activeCampusId }`)
1. **Scheduled renewals** (when `hr.auto_renew_enabled = 1`). For every `PENDING` row with `term_start ≤ today`: call
   `employmentService.issueNextTerm` (the same rules as the button). Success → row `DONE` with the new employee id. If the term is no
   longer ACTIVE (the person left, or it was renewed by hand) → `CANCELLED` ("term changed"). Any other refusal (category deactivated,
   post-retirement cap, no current placement) → `FAILED` with the reason, shown on the Renewals page; **no automatic retry**.
2. **Probation auto-confirm** (when `hr.probation_auto_confirm_enabled = 1`). For every unconfirmed probation of an ACTIVE term where
   `today > endsOn + hr.probation_auto_confirm_days` (default 7) **and** no final review is recorded: set `confirmed_on = endsOn`
   and `auto_confirmed = 1`. An extension moves `endsOn`, so the clock restarts by itself. A probation with a final review recorded
   but no confirmation is **not** auto-confirmed — it stays "past its end date, not confirmed" for HR.
3. **Trainee / NATS auto-close** (when `hr.auto_close_trainee_enabled = 1`). For every ACTIVE term of stage `TRAINEE` or `NATS`
   with `term_end < today`: `employmentService.endEmployment` with `leftOn = term_end`, reason `COMPLETED`.

### Data (new, all needing approval before applying)
- `employee_scheduled_terms` — `id, campus_id, employee_id` (the term to close), `action` (`RENEW`/`CONVERT`), `category_id`,
  `term_start DATE`, `status` (`PENDING`/`DONE`/`CANCELLED`/`FAILED`), `approved_by`, `approved_at`, `executed_at`, `result_employee_id`,
  `reason` (VARCHAR 200 — system text only), `cancelled_by`, `cancelled_at`, audit columns. A generated column + unique key allows
  **at most one PENDING row per term**.
- `employee_probations.auto_confirmed TINYINT(1) NOT NULL DEFAULT 0`.
- `job_runs` — generic (`id, job_name, run_date, started_at, finished_at, status, summary JSON, error_message`), unique
  `(job_name, run_date)`; reused by later scheduled jobs.
- `app_settings` keys: `hr.auto_renew_enabled`, `hr.probation_auto_confirm_enabled`, `hr.probation_auto_confirm_days` (0–60),
  `hr.auto_close_trainee_enabled`, `hr.worker_time`; no new rights (HR.POLICY.EDIT changes them, HR.RENEWAL.EDIT schedules/cancels).

### Screens
- **Renewals page:** the dialog gets a choice **"Do it on the start date automatically"** (default on when auto-renew is enabled) →
  saves a scheduled row instead of acting now; if the start date is today or earlier it acts now, as today. A scheduled row shows
  "Scheduled for 1 June by <person>" with a **Cancel** button; failures show in red with the reason.
- **Policy settings page:** four switches and the two numbers (shadcn `Switch`/`Field`), same save/audit path as today. A status line
  shows "HR worker: running / last seen …" and the last run's counts.
- **Employee page:** the probation card says "Auto-confirmed on <date> (no review recorded)".

### Rules for the scheduled approval (same as the button, checked again by the worker)
The start date must be after the current term started and no later than the day after it ends (no gap — owner decision 2026-11-21,
"keep it"), so "HR's own date" can be earlier than the end date (early conversion) but never leave a hole. The category must be active
and of the right stage. Only one scheduled row per term; cancelling is allowed until it runs.

## Left to the builder
File layout, test names, the exact wording of messages, the job-runs summary shape, Windows service instructions for the runbook,
and updating `Version.MD` and the Phase 1 checklist.

## My calls (please check)
1. A probation with a **final review recorded but not confirmed** is *not* auto-confirmed (HR chose to look at it).
2. Auto-confirm date is the probation **end date**, not the day the worker ran.
3. Trainee/NATS auto-close uses reason `COMPLETED` and `leftOn = term_end`.
4. A scheduled renewal whose term already changed is **cancelled**, not failed.
5. No e-mail/notification to HR yet; HR sees failures and "auto" labels on the screens.
6. The `job_runs` table is generic so the later HR task scheduler can reuse it.

## Answers from the builder check (2026-11-22)
Answered by the existing code (added here so the plan needs no guess):
- **Start date.** `employmentService.issueNextTerm` already takes `termStart` and closes the old term on `termStart − 1 day`, so there is
  never an overlap and never two ACTIVE terms. The scheduled row stores that same `termStart`; no change to the manual behaviour.
- **CONVERT** means Contract → Permanent only, through the same `issueNextTerm` call (`action = CONVERT`). Trainee/NATS → Contract is
  never scheduled (it goes through the add form / `engage`). Probation confirmation is a separate action (below).
- **Probation auto-confirm** only sets `confirmed_on` and `auto_confirmed` on the probation row: no stage change, no new Emp No. The
  "no final review recorded" check uses the existing column `employee_probations.final_review_done_on`. A new worker-only method
  `probationService.autoConfirm(conn, actor, …)` (no permission check, like `employmentService`) does it and writes one audit event
  (`UPDATE`, "Employee <no> auto-confirmed after probation").
- **System actor.** The worker calls `employmentService` and the new `autoConfirm` directly; both already skip permission checks and
  trust the caller. No change to authorization code. The worker loops over every campus and passes each campus id.

My calls (minor, marked so you can check):
- Dates are compared in Asia/Kolkata (`campusToday`). Terms with no `term_end` are skipped.
- A scheduled renewal that runs late (worker down) is executed with its **stored** start date (back-dated); the no-gap rule is still
  met, so it succeeds.
- When HR renews or marks a term as left **by hand** while a scheduled row is PENDING, that same transaction sets the row to
  `CANCELLED` ("done by hand") — a small addition to the manual path, so the page never shows a stale "Scheduled" label.
- With **auto-renew switched off**, the dialog does not offer scheduling and the worker skips PENDING rows (they stay visible). If it is
  switched on later, a row whose start date is more than **30 days** in the past is set to `FAILED` ("not run in time") instead of
  being executed late without anyone looking.
- A `FAILED` row is never retried automatically; HR schedules again (the one-PENDING-per-term key allows it).

Decided by the product owner (2026-11-22):
- **Question 3 → A.** A Contract past its end date with no approved renewal is **left open and flagged overdue**; the worker never closes it.
  Only Trainee and NATS terms are closed automatically. (A fourth "auto-close lapsed contracts" action is therefore **not** built.)
- **Scheduled renewals** are stored in the new `employee_scheduled_terms` table (the "small table" option).
