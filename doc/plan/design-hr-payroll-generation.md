# Design — Payroll generation and the month lock (HRM)

Status update 2026-11-26: **slice 1 built (tests written, not run)**; statutory slices 2-3 pending. Original status: draft for the owner's approval, 2026-11-25.

Status (original): **draft for the owner's approval, 2026-11-25.** Brainstormed with the owner on 2026-11-25. Nothing is built. This is the first slice
of the Payroll menu; Q2 (payroll scope) in `open-questions.md` is **partly answered** by the decisions below.

Sources read: `design-hr-pay-heads-and-wages.md`, `design-hrm-shift-roster.md`, `attendanceMonthReader.js` and the leave, roster and wage
services (to find the write paths that feed pay). HR Policy pp. 40-46 are described in the wages design, not re-read here.

## 1. Intent and why

HR does the monthly salary run outside the system today (Google Sheets). The owner wants a **Payroll** menu whose first screen is
**Payroll generation**: pick an organization and a month, run a check, and — only if the month is clean — **freeze** everything that
feeds pay, calculate, review, and then **Finalise** or **Cancel**.

Why the freeze: a number HR has calculated must not change because someone approved a leave or corrected a punch afterwards. Why the
pre-check: it is better to refuse to start than to start and fail halfway with some modules locked and others open.

## 2. Goals, non-goals, anti-goals

Goals
- A **Payroll** menu under HRM (replacing the greyed "Payroll" entry), first screen Payroll generation.
- A **month lock per organization**: one record, one guard function used by every write path that feeds pay.
- A **pre-check** that refuses to start and lists exactly what is blocking (pending items, missing rates).
- A calculation of each employee's paid days, earnings, HR-entered deductions, **PF, ESI, Professional Tax and LWF**, and net pay.
- A review screen, then **Finalise** (month stays closed for good) or **Cancel** (lock released, calculated rows discarded).
- **Statutory rates, ceilings and slabs live in effective-dated settings** (Settings -> Payroll), never in code. The owner confirms the numbers.
- Everything audited; amounts follow the sensitive-data rules of the wages design (`PAYROLL.VIEW` + the user's sensitive switch).

Non-goals (each a later, separate decision)
- **TDS (income tax on salary)** — needs tax regime and investment declarations we do not store. Later version.
- Payslip PDF/email, bank advice file, payroll journal / accounting export, statutory returns and challans.
- Overtime and double-duty pay, loans and advances, arrears and back-pay, bonus, gratuity, leave encashment, full-and-final settlement.
- An approval workflow for the payroll run (the actor who finalises is recorded and audited; an approval kind can come later).
- Re-opening a Finalised month. A correction after Finalise is a **new row in a later month** (append-only).
- Offline or scheduled runs: the run is started by a person, in a live request or a short server job, never by the worker on its own.

Anti-goals — what would make this a failure even if it works
- A hard-coded PF/ESI/PT/LWF number anywhere in code or seed data that runs in production. Seeds may create **empty** rate rows only.
- A month that ends up half-locked (some modules locked, others open) after a failure or cancel.
- A write path that can still change a locked month because it was missed.
- Any salary amount, total or percentage shown to someone without both keys, including lists, audit rows, logs and errors.

## 3. Approaches considered (decided with the owner)

Month lock:
1. **One shared lock record + one guard function called by every write path (chosen).** `payroll_periods` row per organization and month;
   `assertMonthOpen(conn, organizationId, date)` inside each feeding write's transaction. One place decides; the cost is touching each write path.
2. Per-module lock flags — simpler per module but many places to keep in sync; a failure can leave some locked and some open. Rejected.
3. Database triggers — hard to miss a path but the rule is hidden, hard to test and gives no friendly message; against the repo's layering. Rejected.

Scope of statutory calculation: the owner chose **full payroll (option B)**, then agreed to **leave TDS for later** and to **confirm and supply the rates
personally**, so the engine exists but every number is a setting.

Lock scope: ~~per organization~~ **changed 2026-11-26: per department** (see `design-hr-payroll-by-department.md`, built, migration `0085` applied). The first decision was per organization (eight organizations on the campus; one must not be held up by another's pending items); the owner then asked for the department to be the unit of payroll, so one department does not hold up the rest, different people run different departments and departments are paid on different days. Sections 4, 8 and 9 below were written for the organization: where they say "organization" for the lock, the run or Finalise, read "department" (the organization stays as the department's parent and as the grouping on the screen).

## 4. The design

### 4.1 States

`payroll_periods` — one row per (`organization_id`, `period_month` `YYYY-MM`), `status`:
`OPEN` (no row, or released) -> `LOCKED` (run in progress / awaiting review) -> `FINALISED`. **Cancel** sets the row back to `OPEN` (the
row and its cancel are kept in a history table; the calculated lines are deleted because they were never final — the cancel event, who and why, is audited and
kept in `payroll_period_events`, append-only). `FINALISED` never changes.

A run is only possible for a month that has ended (not the current month) and whose previous month for that organization is `FINALISED`, or has
no employees (first ever run: the owner picks the starting month in settings). Only one `LOCKED` month per organization at a time.

### 4.2 Pre-check (before anything is locked)

A read-only check that returns a list of blockers, each with a count and a link to the screen that clears it. The run does not start while any exist.
Proposed blockers (the builder confirms the list against the real tables):
- attendance requests / regularisations still pending in the month;
- leave applications still pending (submitted, not decided) for days in the month;
- the duty roster of the month not published for an employee who is active in it;
- an active employee with no wage lines in force for the month (a warning, not a blocker — the owner decides; see 7);
- a statutory rate, ceiling or slab **missing for the month** (PF, ESI, PT, LWF) for an applicable employee;
- another month of the organization already `LOCKED`.

### 4.3 Freeze

On "Start run", in **one transaction**: re-run the pre-check inside the transaction, set the period `LOCKED`, write an audit row. If the
pre-check now fails, nothing is locked. The lock is then enforced by the guard (4.4). The run reads a **snapshot taken at lock time**:
attendance is not stored in this system (it is derived from roster + punches + leave on demand), so the run computes each employee's day
result once and stores it in `payroll_run_lines`. Device punches that arrive after the lock are stored as usual but do not change the locked
month; they are fixed after Cancel or in a later month.

### 4.4 The guard — write paths that must call it

`assertMonthOpen(conn, organizationId, date)` refuses with "Payroll for <month> is running or closed. This cannot change." It is called
inside the transaction of every service that changes something payroll reads. First list (the builder verifies completeness by searching
the repo, and each path gets a test):
- attendance requests / regularisations: submit, decide, cancel;
- leave applications: submit, approve (`applyApproved`), withdraw, cancel, opening-balance and credit processing for the month;
- duty roster: save, publish, copy;
- wages: add, change, end, void, copy-from-previous-term when the effective dates touch the month;
- employment changes that change the organization, joining/leaving date, or category inside the month;
- the statutory settings rows in force for the month (a rate cannot be edited under a locked month; a new effective-dated row is allowed).

The organization used is the employee's organization **on that date** (effective-dated employment), not the actor's.

### 4.5 Calculation (per employee, per month)

- **Paid days / loss-of-pay days:** from the same day logic as the attendance month view (roster, punches, leave), within the employment dates.
  Paid leave counts as paid; unpaid leave and unauthorised absence count as loss of pay. Exact day rules (weekly offs, holidays, half days) come
  from the existing attendance rules — the builder reuses them, does not re-derive them.
- **Earnings:** each pay line in force for the month, prorated by paid days over days in the month (Fixed pay heads); Variable heads taken as
  entered. Rounding rule is a setting (P2, open: default round half up to the rupee, flagged as an assumption).
- **HR-entered deductions:** the Deduction pay lines of the wages design, as entered (not prorated).
- **Statutory (computed, employee share and employer share where applicable):** PF, ESI, Professional Tax, LWF. Which pay heads count toward
  each wage ceiling comes from the **treatment flags already on pay heads**. All rates, ceilings, slabs, month rules (e.g. LWF is not monthly
  everywhere) and wage-base definitions are settings the owner confirms.
- **Net pay** = earnings - HR deductions - employee statutory shares. A negative net pay is shown as an exception on review, never silently clipped.
- Money is `DECIMAL`. Per-employee failure (missing data) is shown on the review as an exception row and blocks Finalise until resolved or the
  employee is excluded with a recorded reason.

### 4.6 Screens and menu

HRM -> **Payroll** (new group in `src/constants/nav.js`, replacing the "soon" entry):
- **Payroll generation** — pick organization + month; shows state, pre-check blockers, Start run; during `LOCKED` shows the review table
  (employee, paid / LOP days, gross, deductions, statutory, net, exceptions), a summary strip and **Finalise** / **Cancel** (cancel asks for a reason).
- Payroll history (finalised months) can come in a later slice; this slice shows the list of past runs on the generation screen.
- Settings -> **Payroll** (slice 2): PF, ESI, Professional Tax, LWF rate/ceiling/slab screens, effective-dated, plus rounding and "first payroll month".

Rights (in `permission-catalogue.js`): `HR.PAYROLL.ACCESS`, `HR.PAYROLL.VIEW` (amounts; also needs the sensitive switch), `HR.PAYROLL.RUN` (start /
cancel), `HR.PAYROLL.FINALISE`. Run and Finalise are separate so the person who starts need not be the one who closes.

### 4.7 Data (names are proposals; the builder follows `naming-standard.md`)

`payroll_periods`, `payroll_period_events` (append-only: started, cancelled, finalised, who/when/reason), `payroll_run_lines` (one row per
employee per period, with the day result and every amount as `DECIMAL`), `payroll_run_line_items` (one row per earning/deduction/statutory item
so each number can be explained), and in slice 2 the statutory setting tables. Employees are identified by Emp No only in every screen.

## 5. Delivery slices

1. **Payroll menu, month lock, pre-check, run, review, Finalise/Cancel,** attendance-based gross and net (no statutory yet). Includes the guard in
   every write path. This slice settles the lock and is useful alone.
2. **Statutory settings** screens (PF, ESI, PT, LWF; rounding; first month) — empty until the owner enters rates.
3. **Statutory calculation** plugged into the run, with the "rate missing" blocker.

Each slice gets its own plan file before it is built. Migrations are numbered after `0083` and need approval before applying.

## 6. Constraints

CLAUDE.md rules apply: server-side authorization per record, controller -> service -> repository, one transaction per multi-step write,
audit in the same transaction, paginated lists, shadcn/ui, no new packages without asking, tests written but not run until approved.

## 7. Left to the builder / assumptions to confirm

- The exact list of blockers and of write paths (4.2, 4.4), found by searching the code.
- Whether "employee with no wage lines" is a blocker or a warning (my call: **warning**, shown on review as an exception).
- Rounding (P2): my call is round half up to the whole rupee until the owner decides.
- "First payroll month" setting so history before go-live is not demanded.
- Statutory definitions (wage base per scheme, employer shares, PT frequency, LWF months): **owner supplies**; recorded in `open-questions.md`.

## 8. Calls made after the builder check (2026-11-25) — owner to review

- **Day results:** the run uses the attendance month view's results as they are (including unauthorised absence = loss of pay and half days); no payroll-only day rules. A day with no punch and no request is whatever the month view says, shown as an exception row if it is loss of pay.
- **Guard uses the date of the data** (the attendance / leave / roster / wage date), not the day it is entered. A late correction made in June to a May record is refused while May is Locked or Finalised; for Locked, the fix is Cancel, correct, run again.
- **Cancel discards** the calculated lines and any manual exclusions made on them (the cancel itself, who and why, is kept). Acceptable because nothing was final.
- **Lock is per department and month-wide (changed 2026-11-26; was per organization):** one pending item blocks that department's run only. The pre-check screen is therefore the main user surface and must be clear and linked. See `design-hr-payroll-by-department.md`.
- **Mid-month transfer (replaced 2026-11-26):** ~~an employee appears in each organization's run for the days they belonged to it, in two pieces~~. Now a person has **one payslip for the month, paid by the department of their assignment on the last day they are employed that month** (also for a move between organizations), with the days of the whole month counted in that one line; see `design-hr-payroll-by-department.md` section 4.3. A transfer dated inside a month whose old or new paying department is Locked or Finalised is refused.
- **Before the first payroll month:** months earlier than the "first payroll month" setting are ignored by the previous-month rule; months between go-live and the first run are not demanded.
- **System jobs (leave credits, opening balances):** if the target month is Locked or Finalised the job does not write; it records "deferred" and the item is picked up when the month is open (or lands in the next open month by its own rule). It never fails silently and never writes into a locked month.
- **Variable pay heads:** taken from the pay lines of the wages design; the builder confirms there is a place where a month's variable amount is entered and that it is on the guard list.
- **Run size:** run in chunks per employee, with progress, not one huge transaction; the lock itself is one short transaction. Exact mechanism is the builder's (see the owner's headcount answer).

## 9. Owner's answers (2026-11-25)

- **Finalise is switched off in slice 1.** HR can start, review and cancel a run; Finalise is enabled only when the statutory calculation (slice 3) is in, so nothing permanent is stored without PF / ESI / PT / LWF. The Finalised state, the guard and the history exist from slice 1 but cannot be reached until then.
- **An excluded employee is not paid in that run.** The exclusion and its reason are recorded and shown on the run; paying them later is HR's job outside the system until an arrears feature exists (out of scope here). A run may Finalise with exclusions.
- **Largest organization: about 3,000-4,000 employees.** Too many for one request, so the run is a **background job** that works in chunks and reports progress on the generation screen (state `LOCKED` with "calculating n of N" until done). The lock itself is a short transaction at start. The job must survive a restart (resume from the last finished chunk) and must not be started twice for the same period. The existing `worker/` is not running today, so the builder decides whether the job runs in the worker or as a server-side job started by the app; either needs the owner's approval before anything new is installed (e.g. a queue). The wording "live request" in 4.5 and section 1 no longer applies.
