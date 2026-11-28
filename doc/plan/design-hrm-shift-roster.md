# Design — Shift roster (planned shift per employee per day)

> **Status 2026-11-25:** slice 1 (the department grid, draft / publish by the head, computed lock, history after publish, Copy from previous month) is built per [`plan-hrm-duty-roster.md`](./plan-hrm-duty-roster.md) with migration `0074` (awaiting apply). **Not built:** delegations, correction after the lock, double shifts in the UI, pattern fill / copy week / clear, the optional policy rules, the HR overview, the read API (`rosterReadService`), and the legacy import.

> **Note 2026-11-23:** this design relies on the approval / workflow engine, which was **removed** (owner decision). Every approval, delegation,
> escalation and inbox step described below needs a new design before it is built; read those parts as history.

Status: **design only, owner decisions RD1-RD8 recorded (2026-11-22); awaiting approval of this revision** · Nothing is built, migrated or
committed until it is approved.
Owner decision (2026-11-22): **"build a roster"**, so that leave reads each employee's weekly off from it instead of the applicant marking it
(`design-hrm-leave-applications.md`, decision on its old Q4). This design is therefore a **prerequisite of leave applications** (slice L3).
Builds on: leave and attendance masters (`design-hrm-leave-attendance-masters.md`, migrations `0052` + `0053`: `shifts` with kind
`WORK / WEEKLY_OFF / OTHER_OFF`, the approved matrix `department_shifts`, `holidays` + `holiday_organizations`, the policy values
`hr.attendance_lock_day` 1 / `hr.attendance_lock_time` 18:00), employments / terms / effective-dated assignments (`0031`, `0044`), data scopes
(`src/lib/auth/scope.js`, `user_role_assignments.scope_type` from `0018`), the HR policy settings page (`src/features/hr-policy`). Source of the
rules: HR Policy - TMC Draft 2 (a **draft**): "HODs may map only approved shifts" and the attendance lock. Every number is a setting; nothing
from the policy is written in code.

## Owner decisions (binding, 2026-11-22)

| # | Decision | Where in this design |
| --- | --- | --- |
| RD1 | Roster rights come **only** from a **department-scoped roster role** (`HR.ROSTER.EDIT` scoped to departments); being `departments.head_user_id` gives **no** automatic right. Provision for the **HOD / head**, the department **incharge** (each department has its own) and a **delegate** (a head / incharge delegates roster editing to another user for a date range; audited; revocable; never beyond the delegator's own departments). One person may hold the role in several departments and a department may have several editors (e.g. the Accounts head is also head of Billing and Insurance, each with its own incharge). | Rights and editors; `roster_delegations`; Validations 1 |
| RD2 | The roster is **department-wise**: a department with child departments is rostered **by its children**, each child separately; a department with no children is rostered directly. | Unit of rostering |
| RD3 | **Double shifts** are needed: two (or more, up to a small policy maximum) shifts for one employee on one date. | `roster_entries.slot_no`; Validations 4; Read API; Double-shift days |
| RD4 | A rostered **`OTHER_OFF`** day (night off etc.) inside a leave range is **excluded from leave days**, like a weekly off. | Read API; Fallback; leave design check 4 (already so) |
| RD5 | After publish and **before the lock**, the head **may change a past day**; a history row is always kept; a reason only when the existing switch `hr.roster_change_reason_after_publish` is ON (default **OFF**); the employee is told of changes once the notification service exists. | Changes after publish |
| RD6 | **Publishing is by the department head only** (not the incharge, not a delegate); a delegate of the head may publish **only** if the delegation explicitly includes publish. No approval of the published roster. | Rights; `roster_delegations.can_publish` |
| RD7 | The optional policy rules (max consecutive working days, min weekly offs) **only warn, never block publish**; their numbers are still not given, so both stay **OFF** by default. | Validations 6 |
| RD8 | Publish deadline explained (section "Publish deadline"): a month may be published until its lock; an optional **soft deadline** `hr.roster_publish_deadline_day` only warns / marks the department "late" — switch **default OFF**, the one point left for the owner. | Publish deadline; Owner questions |

## Intent and why

Attendance, leave and payroll all need the same fact: **which shift(s) was this employee planned to work on this date, or was it their weekly
off?** In a hospital that runs 24 x 7 the weekly off moves from week to week and from person to person, so it cannot be a fixed weekday on the
employee. The legacy HRMS keeps it as a duty plan per employee per date; CHAMS needs the same, owned by one service, with a clear read API so
leave (offs inside a range), attendance (expected shifts, punch windows) and payroll (worked / off days) never re-derive it.

## Goals

1. **Roster entries** per (employment, date): one off entry, or 1..`hr.roster_max_shifts_per_day` work shifts (double shift, RD3), drawn
   **only** from the department's approved shift matrix; a weekly off is an entry whose shift has kind `WEEKLY_OFF` (an `OTHER_OFF` shift covers
   other planned offs such as night off).
2. **Department-month grid** (per rosterable department, RD2) for the head / incharge / delegate: employees x days, bulk edit, copy previous
   week / month, pattern fill, clear.
3. **Draft -> Published** per department-month, published by the **head only** (RD6); only published entries are read by other modules.
4. **Lock** after `hr.attendance_lock_day` / `hr.attendance_lock_time` of the next month; before it editors may change any day incl. past days
   (RD5); after it only HR changes an entry, with a reason. Every change after publish is kept in an **append-only history**; every write is
   audited in the same transaction.
5. Rights **only** through department-scoped roster roles plus audited, revocable **delegations** (RD1); HR campus-wide; validations on the
   server, holidays shown on the grid, transfers mid-month handled by effective dating.
6. A small **read API** (`getShiftForDate`, `getWeeklyOffDays`, `getRosterRange`, `getDepartmentDay`) and a stated **fallback** for a date with
   no published entry.
7. Bounded, paginated queries that stay fast for a ~4,600-employee campus.

## Non-goals / anti-goals

- **Not in this design:** punches, attendance marking, late / early / missed-punch rules, overtime, double-duty or night-shift allowance,
  compensatory off, payroll; shift-swap requests between employees and their approval; a roster approval workflow (RD6: the head's publish is
  final); the notifications themselves (M3b, see RD5); the employee's own roster on the mobile app; automatic roster generation / optimisation;
  changing the approved shift matrix (exists in the shift master); the legacy roster import (own runbook, slice R4); the approval engine's
  delegation (M3b, separate concept — see Delegation).
- **Anti-goals:** a shift outside the department's matrix; more than `hr.roster_max_shifts_per_day` entries for one employee on one date, two
  overlapping shifts on one date, or an off entry together with a work shift; a published entry changed without a history row; a locked entry
  changed by anyone but HR, or without a reason; a roster right derived from `head_user_id`; a delegation wider than the delegator's own rights;
  a roster list without a department and a month bound; a policy number in code; leave or attendance reading a **draft**; a policy rule that
  blocks publish (RD7).

## Constraints

CLAUDE.md rules 1-17. Server Action -> service -> repository; one `withTransaction()` per save with `auditService.record()` inside it;
append-only history (rule 7); dates as `DATE`, timestamps UTC `DATETIME(3)`, the campus day and the lock instant in Asia/Kolkata; scope in SQL
via `scopeSql` (never filtered in JavaScript); lists paginated and bounded (rule 16). shadcn only (grid built from shadcn Table / Select /
Popover / Tooltip / Badge, no grid library — **no new npm package**), light / dark, usable at mobile width (horizontal scroll inside the grid
card only, never the page). Navigation in `src/constants/nav.js` (HRM sidebar). Each migration shown to the owner before it is applied.
**RD1 touches authorization** (roster rights + delegation): it is kept inside the roster feature (see Rights) and needs the owner's approval
with this design. Tests written, run only when the owner approves.

## What already exists (checked in the code, 2026-11-22)

- `shifts` (`kind`, `start_time` / `end_time` — required for `WORK` by `chk_shifts_work_times`, `crosses_midnight`, `is_night_shift`, punch
  windows, `is_active`, `legacy_id`) and `department_shifts` (PK department + shift) with `shiftService.saveDepartments`.
- `holidays` per campus; `holiday_organizations` (no rows = every institution).
- `employments` (`started_on`, `ended_on`) -> `employees` (terms) -> `employment_assignments` (`department_id`, `organization_id`,
  `effective_from`, `effective_to`): the department **on a date** is already effective-dated.
- `departments.head_user_id` (a login user), `departments.parent_department_id`. **No "incharge" or reporting-manager field exists.**
- `user_role_assignments` with `scope_type CAMPUS / ORGANIZATION / DEPARTMENT / SELF` + `scope_id` (`0018`), unique per (user, role, campus,
  scope); the Users screen (`src/features/user/components/user-assignments.jsx`) already assigns a role with a DEPARTMENT scope. A DEPARTMENT
  scope covers **exactly** the listed department ids — never their children (`scope.js`). Role assignments are **not** effective-dated
  (assign / remove, audited).
- Approval engine `0033`: no delegation table; `approval_delegations` is planned for M3b and not built.
- Notification engine: `notificationService` is a read stub returning an empty list; the tables come with M3b. **No way to notify yet.**
- The policy settings `hr.attendance_lock_day` / `hr.attendance_lock_time` are stored; nothing reads them yet.
- No user <-> employee link yet (`users.person_id` is planned in leave slice L1), so "my roster" waits for L1.

## Approaches

| | What it is | Cost now | Cost later | Risks |
| --- | --- | --- | --- | --- |
| **A (recommended)** | **Row per employee per day per slot.** Every planned shift is a row; copy / pattern / bulk tools are only ways of *writing* rows | 3 tables + delegations; simple reads (one indexed range); grid = one query per page | ~140k rows a month (+ the few double-shift slots), ~1.7M a year: trivial for InnoDB with the indexes below; history grows only with real changes | More writes on bulk fill (batched); a month nobody fills has no rows (the fallback covers it) |
| B | **Rule / pattern per employee with exceptions** | Smaller storage | Every reader must expand patterns; history must version pattern *and* exceptions | Hospital rosters rotate irregularly, so most months would be all exceptions; double shifts make exceptions the norm; legacy data is per day |
| C | Hybrid: patterns stored, rows materialised by a job | Pattern UI + job + rows | Two sources of truth | A failed or late job = missing rows; the worker is not running today |

**Recommendation: A**, with patterns as a **fill tool only** (applied once to a date range, produces ordinary rows, not stored as a rule).

## Design

### Unit of rostering (RD2)

A roster period belongs to **one department**, and a department's grid holds **only the employees whose assignment on that date is in that
very department** (never those of its child departments). From that:
- **A department with no child departments** (a leaf, e.g. Billing) is rostered directly: one grid per month.
- **A department with child departments** is rostered **through its children**: each child has its own grid, its own period, its own publish
  and its own editors; the parent's grid **never** includes a child's staff. The department picker shows the parent as a heading with its
  children under it.
- **Employees assigned directly to a parent that has children** (e.g. the head of Nursing, the parent's office staff) are rostered in the
  **parent's own grid**, which then holds only those direct employees. The grid header says "Direct staff of <parent> only — staff of
  <children> are rostered in their own departments", and the HR overview lists parents with direct staff so HR can move them to a child if that
  is the real unit. If a parent with children has no direct staff, it has no grid (picker entry disabled: "Rostered by its sub-departments").
- The rule applies at every level of `parent_department_id` (a child that itself has children is rostered by its children in turn).
- A department becoming a parent later (a child is created) changes nothing for past periods; its direct staff stay in its grid until HR
  transfers them (an ordinary effective-dated transfer, see Transfers).
- Rights follow the same rule: a roster role scoped to the parent gives **no** right on its children (`scope.js` matches exact ids); HR assigns
  each department explicitly (the assign dialog may offer "also assign to its sub-departments", which creates one explicit row per child).

### Rights and editors (RD1, RD6)

**Permissions** (migration): `HR.ROSTER.ACCESS` (menu) · `HR.ROSTER.VIEW` (see rosters in scope) · `HR.ROSTER.EDIT` (draft, edit and change
before the lock, including past days) · `HR.ROSTER.PUBLISH` (publish a period — the head) · `HR.ROSTER.DELEGATE` (create / revoke own
delegations) · `HR.ROSTER.CORRECT` (change after the lock, reason required — **campus-wide only**, never scoped, so a department cannot rewrite
its own locked month) · `HR.ROSTER.MANAGE` (HR: see and revoke any delegation in scope, HR overview).

**Roles** (migration, DEPARTMENT-scoped when assigned to department staff; SUPER_ADMIN and ADMIN hold everything campus-wide as today):

| Role | Permissions | Assigned to | Scope |
| --- | --- | --- | --- |
| `ROSTER_HEAD` | ACCESS, VIEW, EDIT, PUBLISH, DELEGATE | the HOD / department head | DEPARTMENT, one assignment per department headed |
| `ROSTER_INCHARGE` | ACCESS, VIEW, EDIT, DELEGATE | each department's incharge(s) | DEPARTMENT, one assignment per department |
| `HR_ROSTER` (or added to the existing HR role) | ACCESS, VIEW, EDIT, CORRECT, MANAGE | HR office | CAMPUS |

- **Incharge = a user holding `ROSTER_INCHARGE` for that department** — the minimal data: **no new incharge table**, the existing
  `user_role_assignments` (DEPARTMENT scope, many users per department, one user in many departments) already holds it, and the Users screen
  already assigns it. HR assigns / removes it there (audited by the user service). The Accounts example = the Accounts head holds `ROSTER_HEAD`
  three times (Accounts, Billing, Insurance); each department's incharge holds `ROSTER_INCHARGE` for that department; Billing then has two
  editors (head + incharge) plus any delegates.
- **Why not a `department_incharges` table now:** it would be a second source of roster rights next to the roles (two places to keep in sync
  for one right), and the incharge's wider meaning (leave's "immediate incharge", one-hour permission L6, leave Q5) is still undecided. If L6
  later needs an effective-dated incharge fact, it gets its own table there and HR keeps assigning the roster role explicitly — rights stay in
  one place. Cost of this choice: role assignments are not effective-dated, so "who was incharge on 3 March" comes from the audit trail, not a
  query (acceptable for rights; the roster history records who changed each cell).
- **`head_user_id` gives nothing.** The HR overview flags departments whose `head_user_id` holds no `ROSTER_HEAD` there, and departments with
  no `ROSTER_HEAD` at all ("nobody can publish"), so HR closes the gap explicitly.
- **Publish (RD6)** needs `HR.ROSTER.PUBLISH` for the period's department: the head's role, or a delegation with `can_publish = 1`. The
  incharge and an ordinary delegate cannot publish. The HR role does not hold PUBLISH; after the lock a never-published month is published by
  HR with `CORRECT` (see Lock).
- Nobody edits the entry of the employment linked to their own user (checked once `users.person_id` exists; until then not enforceable — R1
  states it, L1 switches it on). This also covers a head rostering a department they work in.

**Delegation — `roster_delegations`** (append-only except the one-time revocation columns; rule 7):
`id, campus_id, department_id FK, delegator_user_id FK, delegate_user_id FK, valid_from DATE, valid_to DATE` (both required, `valid_to >=
valid_from`, at most 366 days), `can_publish TINYINT(1) DEFAULT 0`, `reason VARCHAR(300) NULL`, `revoked_at DATETIME(3) NULL, revoked_by NULL,
revoke_reason VARCHAR(300) NULL`, `created_at, created_by`. INDEX (`delegate_user_id, valid_to`); INDEX (`department_id, valid_to`).
- **Create:** the delegator must hold `HR.ROSTER.DELEGATE` **in that department** (head or incharge, by role — a delegate cannot delegate
  again, no chains); `delegate_user_id` is an active user and not the delegator; `can_publish = 1` only when the delegator holds
  `HR.ROSTER.PUBLISH` in that department (the head; an incharge's delegation never includes publish). A delegation over several departments is
  one row per department, written in one transaction; each department is checked separately, so it can never exceed the delegator's own
  departments. Audit `ROSTER_DELEGATION_CREATED` (department, delegator, delegate, dates, can_publish).
- **Effect:** while `valid_from <= today (Asia/Kolkata) <= valid_to` and not revoked, the delegate holds ACCESS, VIEW and EDIT (and PUBLISH when
  `can_publish`) for that department. The dates bound **when the delegate may act**, not which roster dates they edit (the lock still bounds
  those). The delegator's right is **re-checked at use**: if the head / incharge loses their role, every delegation they gave stops working at
  once, without a job.
- **Revoke:** the delegator, or HR with `HR.ROSTER.MANAGE`, sets `revoked_at / revoked_by / revoke_reason` once (no other update, no delete);
  changing dates = revoke + new row. Audit `ROSTER_DELEGATION_REVOKED`. A revoked or expired delegation stays listed (history).
- **Traceability:** every roster save / publish by a delegate records `delegationId` in its audit row and in `roster_entry_history.via_delegation_id`.
- **Where it is enforced:** `rosterAccess` (in `src/features/roster/services/`) computes the actor's roster scope = the permission scopes from
  `getCurrentUser()` **union** the active delegations, per permission, and passes it to `scopeSql` / `canAccessRecord`. The global auth core
  (`getCurrentUser`, `scope.js`) is **not** changed, so a delegation can never leak into any other module.
- **UI:** "Delegates" tab on the roster page for heads / incharges (list own delegations, add: user, departments among their own, dates,
  "may publish" shown only to the head, reason; revoke). HR sees all delegations of the campus, paginated.

**Relation to the approval engine's delegation (M3b).** Separate concept, separate table — **not** reused: (1) the approval delegation does
not exist yet (`0033` has none; M3b plans `approval_delegations`), and the approval engine itself is deferred; (2) it moves the right to
**decide approval steps** (per user, usually out-of-office, per workflow), whereas a roster delegation grants **edit / publish rights on
named departments' rosters**, limited by the delegator's own role scopes — a different shape (department, `can_publish`) and a different
check; (3) coupling roster rights to the approval engine would make the roster (a leave prerequisite) wait for M3b. Neither implies the other:
a roster delegate gets no leave-approval right and an approval delegate gets no roster right. The column names (`valid_from`, `valid_to`,
`revoked_at`, `reason`) are chosen so a later generic delegation engine could absorb this table with one migration, if the owner wants that.

### Data (one migration in R1; numbers from the next free migration, `0054` or later)

**`roster_periods`** — one per department and month, the unit of drafting, publishing and concurrency:
`id, campus_id, department_id FK, period_month DATE` (always the 1st), `status ENUM('DRAFT','PUBLISHED')`, `published_at, published_by NULL`,
`first_published_at NULL`, `entry_count INT` (maintained by the service, for the HR overview), `created_at, created_by, updated_at, updated_by`
(updated_at = the optimistic token). UNIQUE (`department_id, period_month`); INDEX (`campus_id, period_month, status`). Created on the first
save. No "LOCKED" status: the lock is **computed** from the settings at the moment of the write. No "LATE" status either: late is computed
from the optional soft deadline (see Publish deadline).

**`roster_entries`** — the current plan, one live row per employment, date and **slot** (RD3):
`id, campus_id, period_id FK, employment_id FK, employee_id FK` (the term live on that date), `department_id FK` (the department of the
assignment **on that date**, snapshot — see Transfers), `organization_id` (snapshot, for scope and holidays), `roster_date DATE`,
`slot_no TINYINT UNSIGNED NOT NULL DEFAULT 1`, `shift_id FK`, `source ENUM('MANUAL','COPY','PATTERN','IMPORT','CORRECTION')`,
`created_at, created_by, updated_at, updated_by`.
UNIQUE (`employment_id, roster_date, slot_no`); CHECK (`slot_no BETWEEN 1 AND 9`) as a hard ceiling — the working maximum is the policy value
`hr.roster_max_shifts_per_day` (validated 1-3 on the policy page), enforced by the service; INDEX (`department_id, roster_date`) for the grid
and attendance; INDEX (`period_id`). Slots are numbered **in start-time order** (the service renumbers the day's entries on every save, so
slot 1 is always the earliest). A night shift belongs to the date it **starts** (`crosses_midnight` tells attendance the end is the next day).

**`roster_entry_history`** — append-only, never updated or deleted:
`id, campus_id, employment_id, roster_date, slot_no, department_id, period_id, change_kind ENUM('PUBLISHED','CHANGED','ADDED','CLEARED',
'CORRECTED','TRANSFER_RELEASED','IMPORTED')`, `old_shift_id NULL, new_shift_id NULL`, `reason VARCHAR(300) NULL` (required for CORRECTED, and
for any post-publish change while `hr.roster_change_reason_after_publish` is ON), `via_delegation_id NULL`, `batch_id CHAR(26)` (one save = one
batch, ties the rows to its audit event), `created_at, created_by`. INDEX (`employment_id, roster_date`); INDEX (`period_id, created_at`).
Because slots are renumbered by start time, history compares a day's **set** of shifts: a second shift added = `ADDED` for its slot, removed =
`CLEARED`, a shift replaced = `CHANGED`.
- While a period is **DRAFT**, edits change `roster_entries` in place and write **no** history; the audit row of the save carries the counts.
- **Publish** writes one `PUBLISHED` history row per entry (the baseline "as published").
- After publish, every change writes history rows (old -> new), and a correction is always a new history row. "What was planned on date d as
  of time t" = the baseline plus the history rows before t. `roster_entries` is only the current state.

**Settings** (`app_settings`, `INSERT IGNORE`, Policy settings page, group "Roster"); switches default OFF unless the owner asked for the rule:
- `hr.roster_max_shifts_per_day` '2' (RD3; 1 turns double shifts off; the page allows 1-3).
- `hr.roster_daily_hours_warning_enabled` '1' + `hr.roster_daily_hours_warning` '16' (placeholder hours; RD3 asked for the warning, so it is
  ON; it only warns).
- `hr.roster_max_consecutive_work_rule_enabled` '0' + `hr.roster_max_consecutive_work_days` '6' (placeholder, RD7) ·
  `hr.roster_min_weekly_off_rule_enabled` '0' + `hr.roster_min_weekly_offs_per_week` '1' (placeholder, RD7).
- `hr.roster_change_reason_after_publish` '0' (RD5).
- `hr.roster_publish_deadline_enabled` '0' + `hr.roster_publish_deadline_day` '25' (placeholder, RD8; owner question 1).
Number fields are disabled (value kept) while their switch is off, as on the leave switches; `hrPolicyService` gets the keys in `KEYS` /
`SWITCHES` with these defaults.

### Lock

The month M of a period locks at `hr.attendance_lock_day` of month M+1 at `hr.attendance_lock_time`, Asia/Kolkata (defaults: 1st of next month
18:00). A write is checked against the lock per date. After the lock: `EDIT` is refused ("This month is locked for attendance. Ask HR to correct
it."); `CORRECT` writes with `source = CORRECTION`, history `CORRECTED` with the reason, one audit row per corrected cell (`ROSTER_CORRECTED`,
employment, date, slot, old / new shift code, reason — no sensitive values). Publishing a never-published month after its lock needs `CORRECT`
(HR), since the head's `PUBLISH` ends at the lock.

### Publish deadline (RD8)

There are two different dates; only the first one is enforced.
- **Hard limit = the lock.** The roster for month M can be drafted and published by the head **at any time until the lock** — the
  `hr.attendance_lock_day` of month M+1 at `hr.attendance_lock_time`. Until then the head / incharge / delegates can also change it (RD5). After
  the lock only HR changes or publishes it, with `CORRECT` and a reason.
- **Soft deadline (optional, switch `hr.roster_publish_deadline_enabled`, default OFF).** When ON, HR expects month M to be published by day
  `hr.roster_publish_deadline_day` of month **M-1**, end of that day (23:59 Asia/Kolkata; a day beyond the month's length means its last day).
  After it, a department whose period for M is not PUBLISHED (or does not exist) is shown as **"Late"** on the HR overview and the grid header
  says "Publish was due on <date>". **Nothing is blocked**: the head can still publish until the lock. Nothing is stored; "late" is computed,
  so changing the setting applies at once. (Reminders by bell / mail wait for M3b.)

**Example — the April 2027 roster** (lock day 1, lock time 18:00; soft deadline day 25, switch ON):

| When (Asia/Kolkata) | What happens |
| --- | --- |
| any time in March 2027 | The Billing incharge drafts April; the head reviews; staff applying for April leave see "not rostered" until publish (leave fallback) |
| **25 Mar 2027, 23:59** | Soft deadline. From 26 Mar, Billing shows "Late" on HR's overview if April is still a draft. With the switch OFF nothing is shown |
| 28 Mar 2027 | The Billing head publishes April (allowed — the soft deadline never blocks). "Late" disappears |
| 1-30 Apr 2027 | April is worked. Editors may still change any April day, past days included (RD5); each change after publish is a history row |
| **1 May 2027, 18:00** | Lock. April can no longer be edited or published by the department; only HR with `CORRECT` + reason |

Why the soft deadline exists: staff apply for leave a few weeks ahead, and every leave day on an unpublished date is counted as a calendar day
with `ROSTER_MISSING` — publishing a week before the month starts avoids most of those. Whether to switch it on, and which day, is owner
question 1.

### Validations (server, in `rosterService`; the grid shows the same result before saving)

1. Actor: `EDIT` (or `CORRECT` after the lock; `PUBLISH` for publish) in the actor's **roster scope** (role scopes + active delegations, see
   Rights) for the **period's department**; period of the actor's campus.
2. Shift: exists, `is_active`, of the campus, and **in `department_shifts` for the period's department**. A shift removed from the matrix or
   deactivated later does not invalidate existing entries; the grid marks them "no longer approved" and a new save of that cell must pick an
   approved shift.
3. Employee: the employment is live on the date, a term covers the date, and **the assignment on that date is in the period's department**
   (RD2: never a child's or parent's staff). A date outside that range is not editable in this department's grid.
4. **Entries of one day (RD3):**
   - (a) a day is **either** exactly one off entry (`WEEKLY_OFF` or `OTHER_OFF`) **or** 1..`hr.roster_max_shifts_per_day` `WORK` entries —
     an off never combines with a work shift, and two offs never share a day;
   - (b) the `WORK` shifts of one day **must not overlap**: each is the interval [start, end) on the date's clock, `end + 24 h` when
     `crosses_midnight`; back-to-back is allowed (end = next start); the same shift twice on one day is refused;
   - (c) the first shift of the day must not overlap the previous date's shift that crosses midnight, and a crossing shift must not overlap the
     next date's first shift (read from the neighbouring dates, across period boundaries);
   - (d) **total hours warning** (`hr.roster_daily_hours_warning_enabled`): when the day's `WORK` durations add up to more than
     `hr.roster_daily_hours_warning` hours, the cell shows a warning on save and publish; it never blocks.
   (a)-(c) are refusals; the UNIQUE key is the database's last guard.
5. Date inside the period's month; save size <= 2,000 entries (the builder may lower it).
6. **Optional rules, warnings only (RD7)**, only when their switch is ON (default OFF): (a) at most `hr.roster_max_consecutive_work_days`
   consecutive days with any `WORK` entry (a double-shift day counts as one day), counted across period boundaries; (b) at least
   `hr.roster_min_weekly_offs_per_week` `WEEKLY_OFF` days in every Monday-Sunday week (R-A3) fully inside the employee's assignment. A breach is
   a warning on the cell on save, and a **warning list** (employees, weeks) in the publish confirm dialog; **publish goes ahead**, and its audit
   row records the warning counts.
7. **Leave guard (added by leave slice L3, not R1):** a day inside a PENDING or APPROVED leave range of that employee cannot be changed between
   "work" (any `WORK` entries) and "off" (an off entry), because that would change the leave days already counted — "Change or cancel the leave
   first" (HR's `CORRECT` can, and the leave service gets the `onRosterChanged` hook decided in L3). Adding or changing a second `WORK` shift on
   a work day does not change leave days and is allowed. The roster service exposes a guard registry so it does not import leave code.

### Double-shift days (RD3)

- **Grid:** a cell shows the day's codes stacked (e.g. "M" over "E", two small badges) with a small "2" corner marker; the row height stays
  fixed. Clicking a cell opens a shadcn Popover with one Select per slot, "Add shift" (hidden when the day holds an off, or when
  `hr.roster_max_shifts_per_day` is reached) and a remove button per slot; overlap / hours messages show inline before saving. Range tools:
  **"Set shift"** replaces each selected day's entries with that one shift; **"Add shift"** adds it as a further slot where 4 (a)-(c) allow it
  and skips (and counts) the rest. Copy week / month copies all slots of a day; a pattern step may be a combination ("M+E"). The header counts
  "double-shift days" for the month.
- **History / audit:** per slot (above).
- **Leave:** a date counts **once** — a double-shift work day inside a leave range is **one** leave day (or 0.5 for a half day), the same as a
  single-shift day; the shifts are recorded on the leave day for the record (R-A9).
- **Attendance (later design):** each slot is its own expected shift with its own punch windows; how a day with one of two slots worked is
  marked is attendance's rule. Payroll / allowances for double duty are out of scope.

### Changes after publish, before the lock (RD5)

- Any editor of the department (head, incharge, active delegate — R-A10) may change **any** day of a published, unlocked period, **past days
  included**; the period stays PUBLISHED and the change is live at once for leave / attendance reads.
- Every change writes `roster_entry_history` rows (`CHANGED` / `ADDED` / `CLEARED`, old -> new, actor, delegation) — never skipped.
- Reason: optional by default; required when `hr.roster_change_reason_after_publish` is ON (default OFF), for a change to today or an earlier
  date (future-day changes never need one).
- **Telling the employee:** the notification engine does not exist yet (`notificationService` is a read stub; tables in M3b). R1-R3 therefore
  do not notify; the history already holds everything needed. When M3b lands, `rosterService` calls the notification service **inside the save
  transaction** with **one notification per affected employee per save** (not per cell: "Your roster for 3, 4 Apr changed: E -> N"), after a
  publish one "April roster published" per employee; "my roster" (R3) marks changed days from the history in the meantime.

### Holidays on the grid

Each column shows the campus holidays; a cell shows the holiday marker only when the holiday applies to that employee's institution. A holiday
does **not** change or require a roster entry. Leave excludes holidays from leave days whatever the roster says.

### Transfers between departments mid-month

The department of an employee on a date comes from `employment_assignments` (effective-dated). Each entry keeps the department **at the time it
was written** (`roster_entries.department_id`). A transfer effective on date T (including parent <-> child department, RD2):
- **Old department's grid** shows the employee up to T-1 only; **new department's grid** from T. Both months are drafted / published separately.
- **Entries already written in the old department for dates >= T** (all slots) are released by `rosterService.releaseAfterTransfer(conn,
  employmentId, T)`, called by the employment service inside the transfer transaction: in a DRAFT period deleted; in a PUBLISHED, unlocked
  period deleted with a `TRANSFER_RELEASED` history row; **locked dates are never touched**.
- **Reads are safe even before the hook exists:** the read API returns entries only when their `department_id` equals the assignment's
  department on that date; a stale entry reads as "no roster" and the fallback applies.

### Read API (`rosterReadService`, the only way other modules read the roster)

All reads return **published** entries only, bounded by date, scoped by the caller's own service (leave / attendance pass a server-side `conn`
and do their own authorization; these reads do not check rights). A "day" is always returned with its kind and the ordered list of its
shifts (RD3):
- `getShiftForDate(conn, employmentId, date)` -> `{ date, dayKind: 'WORK' | 'WEEKLY_OFF' | 'OTHER_OFF', shifts: [{ slotNo, shiftId, code, name,
  kind, startTime, endTime, crossesMidnight, isNightShift }], totalWorkMinutes, departmentId, organizationId }` or `null` (no published entry).
  `shifts` has one element on an off day and 1..max on a work day, in slot (start-time) order.
- `getRosterRange(conn, employmentId, from, to)` -> `{ days: [{ date, day | null }] }` (`day` = the shape above), range <= 366 days.
- `getWeeklyOffDays(conn, employmentId, from, to)` -> `{ weeklyOff: [dates], otherOff: [dates], work: [dates], multiShift: [dates], missing:
  [dates] }`, range <= 366 days. Each date appears in exactly one of `weeklyOff / otherOff / work / missing`; `multiShift` is the subset of
  `work` with 2+ shifts. Leave treats `weeklyOff` **and** `otherOff` as not leave days (RD4), `work` as leave days (one per date), `missing`
  with the fallback.
- `getDepartmentDay(conn, departmentId, date, { page, pageSize <= 200 })` -> one row per employment with its day (all slots), paginated by
  employment, for attendance's daily run.
- `getPeriodStatus(conn, departmentId, month)` -> `{ status, publishedAt, lockAt, isLocked, softDeadlineAt | null, isLate }`.

### Fallback: a date with no published roster entry (the rule leave and attendance follow)

- **Leave:** a date in the leave range with no published entry is counted as a **leave day** (calendar day), **except** an applicable holiday.
  The application gets the flag `ROSTER_MISSING` and the list of those dates; the approvers see the flag; **approval is the confirmation**. A
  roster published later changes nothing automatically: HR corrects by cancel-and-reapply or a ledger adjustment (`HR.LEAVE.ADJUST`).
  A published `WEEKLY_OFF` or `OTHER_OFF` date is never a leave day (RD4).
- **Attendance (later):** no published entry = "not rostered" — shown as an exception for the head / HR, never silently a working day or off.

### Bulk editing (grid UI, `/hr/roster`)

- **Pick** organization -> department (only departments in the actor's roster `VIEW` scope incl. delegations; parents with children grouped,
  RD2) -> month (`<` / `>` and a month picker; one month). The header shows status (Draft / Published on ... by ...), lock time ("Locks on
  1 May 18:00"), the soft deadline when ON ("Publish due 25 Mar" / "Late"), and counts (filled / empty / double-shift days).
- **Grid:** rows = employees assigned to **this** department on any day of the month (paginated 50 per page, sorted by Emp No or name; search
  by name / Emp No), columns = days (weekday + holiday marker). A cell shows the day's shift code(s), coloured by kind via theme tokens, greyed
  with a tooltip outside the employee's assignment or employment. Cell editing and range tools as in "Double-shift days".
- **Tools** (each previews the cells it will change, then writes them in one save): **Copy previous week**, **Copy previous month** (weekday
  alignment, 28 / 35 days back — R-A4), **Pattern fill** (a sequence of steps, e.g. M M E E N N WO or M+E, from a start date, per-employee start
  offset; not stored), **Clear** (range or selected employees, draft or before lock only). Only cells the employee can hold are written; others
  skipped and counted in the preview.
- **Save** sends the changed days with the period's token; **Publish** (button shown only with `PUBLISH` in this department — the head or a
  delegate with publish) opens a confirm dialog with the validation summary and the RD7 warnings, then sets PUBLISHED and writes the baseline.
  Unsaved changes are kept in page state only (rule 17).
- **Delegates** tab (Rights). **HR overview** (`/hr/roster/overview`, campus `VIEW` + `MANAGE`): departments x status for one month (Draft /
  Published / Not started / Late, cells empty), departments with no `ROSTER_HEAD`, parents with direct staff, active delegations — paginated.
- **History** dialog per cell and per employee-month (history rows incl. slot and delegation, paginated).

### Concurrency and transactions

One save = one transaction: lock the period row (`SELECT ... FOR UPDATE`, create it if missing via `INSERT ... ON DUPLICATE KEY`), compare the
token, validate all days (incl. the neighbouring dates for 4 (c)), write entries in chunks of 500 (delete + insert of the changed days' slots,
since slots renumber), write history rows (published periods), bump `entry_count` / token, one audit row `ROSTER_SAVED` (department, month,
counts, batch id, delegation id) — or `ROSTER_PUBLISHED` (with warning counts) / one `ROSTER_CORRECTED` per corrected cell. A delegation
created / revoked is its own transaction with its own audit row. Lock order: period, then employment rows (as the transfer takes them).

### Performance (~4,600 employees, ~150 departments)

- Rows: ~4,600 x 30 = ~140k a month plus the double-shift slots (a small fraction), ~1.7M a year, ~8.5M in five years — well inside InnoDB with
  UNIQUE (employment_id, roster_date, slot_no) and INDEX (department_id, roster_date); no partitioning, no cache, no Redis.
- Grid page: one query for the page's employees (`LIMIT 50`), one for their entries in the month plus one day either side (for 4 (c)) — at most
  50 x 33 x max slots rows; holidays one query.
- Roster scope: the actor's active delegations are one indexed query (`delegate_user_id, valid_to`) per request.
- Largest department saved as a whole month: <= 2,000 entries per save, chunked; leave: one indexed range read per application; attendance
  daily: `getDepartmentDay`, paginated.

### Services (one owner each)

`rosterService` (the only writer of `roster_periods`, `roster_entries`, `roster_entry_history`, `roster_delegations`: save, publish, correct,
delegate / revoke, release after transfer, guard registry) · `rosterAccess` (the actor's roster scope = role scopes + active delegations) ·
`rosterReadService` (the read API; read-only) · `rosterQueryService` (grid, overview, delegations, history lists for the UI, with rights and
`scopeSql`). Pure rules (lock instant, soft deadline, day-entry rules incl. overlap across midnight, consecutive-days and weekly-off checks,
pattern and copy expansion) in `src/features/roster/rules/` with table tests. Everything in a new `src/features/roster/` feature.

### Legacy import (slice R4, own runbook; no query now)

The legacy HRMS keeps planned shifts per employee per date (tables named like `hrm_shift_plan` / `duty_plan` in `medi_hrm`). The import maps
employee -> employment via the legacy Emp No, shift -> `shifts.legacy_id`, department -> the assignment on the date (mismatches reported, not
loaded), several legacy shifts on one date -> slots in start-time order (a day breaking rule 4 is reported, not loaded), into `roster_entries`
with `source = IMPORT`, periods PUBLISHED, one `IMPORTED` history row per entry; idempotent, dry run with a reconciliation report first. A shift
not in the department's matrix is reported (fixed by HR first or skipped — decided in the runbook).

## Assumptions (my reading; each to be confirmed or corrected)

- **R-A3** A "week" for the optional weekly-off rule is Monday-Sunday.
- **R-A4** "Copy previous month" aligns by weekday (28 / 35 days back), not by date number.
- **R-A5** Draft edits are not history (only the audit counts); history starts at publish.
- **R-A7** A shift removed from the matrix or deactivated keeps its existing entries valid.
- **R-A8** An empty cell (no entry on a date) is allowed; the fallback handles it.
- **R-A9** A double-shift day inside a leave counts as one leave day per date (0.5 for a half day), never two.
- **R-A10** Changing a published past day before the lock (RD5) is open to every editor of the department (head, incharge, active delegate),
  not to the head alone; publishing stays head-only (RD6).
- **R-A11** Default `hr.roster_max_shifts_per_day` = 2 and the daily hours warning ON at 16 h (placeholder) — HR can change both on the policy
  page.
- (R-A1, R-A2 and R-A6 of the first draft are replaced by RD2, RD6 and RD4.)

## Risks

- **Adoption:** if heads do not publish before staff apply for leave, applications carry `ROSTER_MISSING` and count more days — mitigated by the
  HR overview, the optional soft deadline (RD8), the legacy import and copy-previous-month.
- **Nobody can publish:** a department with incharges but no `ROSTER_HEAD` cannot publish (RD6) — flagged on the HR overview.
- **Role assignments are not effective-dated:** "who was incharge when" comes from the audit trail; the roster history records the actual
  editor of each change.
- **Large departments on a phone:** a 31-day grid is wide, wider with double shifts; mobile gets horizontal scroll in the card and a per-employee
  week view (builder).
- **Back-dated transfers** into locked months need HR correction; reported on the HR overview.
- **The lock is computed:** changing `hr.attendance_lock_day` re-opens or closes months at once — the policy page warns before saving it.

## Left to the builder

Colours (theme tokens only) per shift kind, the stacked-cell look, grid keyboard navigation, range-selection gesture, exact messages,
info-dialog wording, page sizes <= the bounds above, fixtures, the order of tool buttons. A rule that needs a new column goes back to the owner.

## Slicing (one plan each, in order)

1. **R1 — Roster core, rights and read API** (prerequisite of leave L3). Migration: `roster_periods`, `roster_entries` (with `slot_no`),
   `roster_entry_history`, `roster_delegations`, `HR.ROSTER.*` permissions, roles `ROSTER_HEAD` / `ROSTER_INCHARGE` / HR roster rights, the
   settings above. `rosterAccess` (roles + delegations), delegation create / revoke + Delegates tab, `rosterService` save / publish (head or
   publishing delegate) with validations 1-5 incl. double-shift rules, computed lock, `rosterReadService` (all five reads), grid with cell
   popover (slots) and range "Set / Add shift", holiday markers, period header, policy page "Roster" group. *Exit: HR gives a head and an
   incharge their roles; the incharge drafts, the head publishes; a double shift is saved and an overlap refused; `getWeeklyOffDays` returns
   weekly and other offs; a delegate edits only inside the dates; a locked month refuses EDIT.*
2. **R2 — Bulk tools, optional rules, transfers.** Copy week / month, pattern fill (incl. "M+E"), clear, with preview; optional rules 6a / 6b
   (warnings only); `releaseAfterTransfer` from the employment transfer transaction. *Exit: a month filled in three actions; publish with rule
   warnings goes through; transfers release future entries.*
3. **R3 — HR correction, history, overview.** `CORRECT` after the lock with reason, history dialogs, HR overview (status, Late when the soft
   deadline is ON, missing heads, parents with direct staff, delegations), "my roster" (read-only, SELF) once `users.person_id` exists (L1).
   Notifications to employees when M3b exists (RD5).
4. **R4 — Legacy roster import** (own runbook), before go-live of leave.

## Tests and gates

Written with each plan, **run only when the owner approves**. Unit: lock instant and soft deadline (settings, Asia/Kolkata, month ends, day 31
in short months); day-entry rules (off alone, max slots, overlap incl. back-to-back, across midnight from the previous / into the next date,
hours warning); optional rules ON / OFF as warnings; copy alignment; pattern expansion with offsets and combinations; `getWeeklyOffDays`
classification incl. `otherOff` and `multiShift`; roster scope = roles + active delegations (expired, revoked, delegator lost role, publish
only when `can_publish` and the delegator is head). Integration (`chams_test`): unique (employment, date, slot); token conflict; draft
invisible; publish baseline; post-publish changes write history (past day, reason switch ON / OFF); head-only publish (incharge refused,
delegate refused unless `can_publish`); a delegation outside the delegator's departments refused; `head_user_id` alone gives no right; a
parent's role gives no right on a child; a parent grid excludes children's staff; EDIT refused after lock, CORRECT allowed; stale entry after
transfer reads as missing; `releaseAfterTransfer` never touches locked dates; grid query bounded. Component: cell popover with slots, range set /
add, delegation dialog, publish dialog with warnings. E2e: HR assigns roles; incharge fills with pattern; head publishes; a delegate edits;
leave preview shows the offs (once L3 exists). Migrations shown before applying; `npm run lint`, `npm run build`; phase checklist and
`Version.MD`.

## Owner questions (left after RD1-RD8)

1. **Soft publish deadline (RD8):** switch it on? If yes, which day of the previous month (placeholder 25: April's roster due by 25 March)?
   It only marks departments "Late" for HR and never blocks; the hard limit stays the lock. Default until answered: **OFF**.

Not blocking R1 (defaults stated in the design; correct them whenever convenient):
- The policy numbers for max consecutive working days and min weekly offs per week (RD7 rules stay OFF until given).
- Confirm the proposals R-A9 (a double-shift day = one leave day), R-A10 (all editors may change a published past day before the lock) and
  R-A11 (max 2 shifts a day; 16-hour warning).
- Approval of the RD1 data proposal (incharge = department-scoped `ROSTER_INCHARGE` role, no incharge table; delegates in a separate
  `roster_delegations` table, not the approval engine's) — it is a schema and authorization change, so it is approved with this design.

## Owner decisions 2026-11-22

The owner answered **"your recommendations"** to every remaining question. Binding from 2026-11-22:

| Item | Decision |
| --- | --- |
| Soft publish deadline (RD8, owner question 1) | **ON at day 25** of the previous month: `hr.roster_publish_deadline_enabled` default **'1'**, `hr.roster_publish_deadline_day` **'25'**. It only marks a department "Late" for HR; it never blocks (the lock stays the hard limit). |
| Max consecutive working days / min weekly offs (RD7) | The policy numbers were **not given**: those rules stay **OFF** until HR supplies them. |
| R-A9 | **Confirmed**: a double-shift day inside a leave is one leave day (0.5 for a half day). |
| R-A10 | **Confirmed**: any editor of the department (head, incharge, active delegate) may change a past day of a published, unlocked period before the lock. |
| R-A11 | **Confirmed**: at most 2 shifts a day (`hr.roster_max_shifts_per_day` = 2); the daily-hours warning ON at 16 h. |
| RD1 data proposal | **Approved**: incharge = a department-scoped role (`ROSTER_INCHARGE`), no incharge table; delegates in a separate `roster_delegations` table (not the approval engine's). |

The settings seed of the roster migration therefore uses `hr.roster_publish_deadline_enabled` = '1' (not '0' as written in the Design section above).
