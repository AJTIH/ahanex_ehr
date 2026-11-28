# Design — Leave requests and approval (apply, approve, debit, cancel, HR/HOD follow-up, attendance link)

Status: **design, awaiting owner approval** · 2026-11-25 · Nothing is migrated, built or committed until it is approved.
Replaces the approval parts of `design-hrm-leave-applications.md` (2026-11-22), which was written for the approval engine that was removed on
2026-11-23. Its apply checks (1-14) are kept here, re-stated and corrected against the code as it is today.
Builds on: leave credits and balances (`design-hrm-leave-credits-and-balances.md`, ledger `leave_balance_entries`, migration `0073` — **to be applied
first**), leave and attendance masters (`0052`/`0053`), the duty roster (`0074`, `rosterReadService`), attendance punches and day status
(`0075`-`0078`, `src/features/attendance/`), employments and terms (`0044`), the user <-> person link (`0059`), the approval workflow
(`plan-approval-workflow.md`, `plan-approval-workflow-v2.md`, migrations `0062`-`0069`), HR policy settings (`hrPolicyService`).
**Owner answers 2026-11-25:** the **Director is a named person** (no Director role; the Director stage uses the existing "named person" approver source);
**a doctor is identified by the existing "Is doctor" check box on the employee master** (`employees.is_doctor`, migration `0060`) — no new switch.
**LR1 built 2026-11-25** (plan `plan-hrm-leave-requests-lr1.md`; migration `0080` applied 2026-11-25, tests written and not run): the My leave page (apply with a live
preview), approval through the `LEAVE` / `LEAVE_DIRECTOR` kinds, the ledger debit on HR's approval, withdraw and cancel, and the Applications list. Decisions D1-D9 of
that plan change this design in these places: the rights are **`HR.MYLEAVE.ACCESS`** (the My leave menu; an employee needs no data right to apply for themselves),
**`HR.LEAVE.APPLY`** (on behalf of an employee in scope) and **`HR.LEAVE.CANCEL`** (campus-wide; given to SUPER_ADMIN, ADMIN and HR_MANAGER); an `EMPLOYEE` role exists
(HR assigns it); there are no drafts; certificate upload, the apply-on-behalf screen, the overdue badge / escalation, the department calendar and the attendance codes
are later slices; the debit runs in the kind's execution handler (see the Approval section) and a rejected / returned / withdrawn request is followed by the
application through a generic close hook (`closeHandlers`) in the approval engine.
**LR3 built 2026-11-25** (plan `plan-hrm-leave-attendance-codes-lr3.md`; migration `0081` **not applied**, tests written and not run): approved leave shows as the leave type's code
(three settings on the Leave types screen: full day, half day worked, half day no punch; an empty one shows the type's own code) on My attendance, Team attendance and the
Attendance report; a waiting application only adds a note and never lets the day become UA; half a day of leave has no late / early deduction; **UA** (unauthorised absence)
appears once the absence can no longer be put right (the day + the attendance rule's "regularise within" days, or the 1st of the next month, whichever is earlier). Still later:
the apply-on-behalf screen, the overdue badge / escalation, the department calendar and the unapplied-leave list for heads.
**LR4 built 2026-11-25** (plan `plan-hrm-leave-followup-lr4.md`; migration `0082` applied: one index on `notifications`; tests written and not run): Applications filters + the overdue rule (the earlier of the step's day + `hr.hod_approval_days` and the 1st of the next month) + Remind (bell note and e-mail copy), apply on behalf (screen), the "Not applied" list and the department leave calendar for heads and HR. The daily 11:00 push and automatic escalation stay later. Owner answers B1-B4 (2026-11-25): the overdue rule covers every step: the head's, the Director's and HR's; Remind sends a bell note and an e-mail copy; the calendar says only "On leave"; a list the head opens is enough (no 11:00 push). Recorded in `open-questions.md`.
Source of the rules: **HR Policy - TMC Draft 2, pp. 30-35** (`design_templates/hr_Policy/`) — a **draft**; every number is read from a setting or an
entitlement row, never written in code. **Integliqo** (the current system) is a **reference only** (owner, 2026-11-25): nothing in this design
copies its data or behaviour; screens and codes are shown only where the owner already gave them (`design_templates/attendance_arking/`).

## Intent and why

Credits and balances exist, but an employee still cannot ask for leave, nobody can approve it in the HRMS, and an approved leave day still reads
"Absent" in attendance. The policy is explicit that "employees do not proceed on leave unless the leave has been formally approved in the HRMS by the
concerned HOD or directors". This stage makes leave real end to end: **apply -> approve -> debit the ledger -> show in attendance**, with the policy's
deadlines (HOD 3 days, attendance lock, late applications) visible to HR and HODs.

## Goals

1. **Apply** for leave (type, from / to, half day where allowed, reason, certificate where required). Before sending, the screen shows the days
   counted, the balance after, any conversion (CL -> AL), and **which approvals the request will need**.
2. **Day counting** that skips the employee's institution holidays and **roster weekly offs** (published roster only), with a fallback for dates
   with no roster entry (flagged, not blocked).
3. **Policy rules enforced on the server**, each rule with an ON/OFF switch where the policy leaves room (see "Rules").
4. **Approval** HOD -> (Director when a rule requires it) -> HR final, through the existing approval workflow; the ledger is **debited only when the
   final approval lands**, in the same transaction.
5. **Withdraw / cancel** with reversal rows; **emergency (provisional) leave** and **late applications** handled as policy describes.
6. **HR / HOD follow-up:** applications list, overdue-for-HOD badge and escalation, "not rostered" and "late" filters, department calendar, the daily
   11:00 "unapplied leave" list for HODs.
7. **Attendance link:** approved leave shows on My attendance, Team attendance and the Attendance report as the right code (CL, EL, SL, ...) instead
   of "Absent".
8. Everything audited, every list paginated and date-bounded.

## Non-goals / anti-goals

- **Not in this design:** one-hour permission, on-duty, missed-punch regularisation, compensatory off, night off (each is its own later request type;
  the document-kind pattern below is what they will reuse); weekly-off "five days of work" eligibility; national / festival holiday eligibility
  (30-of-90, 7-day rules); payroll / LOP deduction; the "break in service after 8 days" marking; notice-period leave rules; partial cancellation
  (shortening an approved leave); delegation / out-of-office for leave (the approval delegations feature already exists and applies to any kind);
  mobile app; e-mail / SMS reminders (in-app only until the notification engine exists); legacy opening balances (own import, slice L6).
- **Anti-goals:** a policy number written in code; a balance column updated in place; a ledger row updated or deleted; a leave type matched by name
  in a rule (rules read flags and entitlement rows — the only code-based reads are CL, AL, LWP, SL through constants, as in the credits design); a
  second approval inbox; an approver who is the applicant; weekly offs typed by the applicant; a leave list without a date bound; the Emp ID shown
  (Emp No only); the ESI flag or gender read by the browser or put in audit / logs.

## Constraints

CLAUDE.md rules 1-17. Layering Server Action -> service -> repository. One `withTransaction()` per write with `auditService.record()` inside it.
Ledger and approval history append-only (rule 7). Days `DECIMAL(5,1)`; dates `DATE`; timestamps UTC `DATETIME(3)`; campus day Asia/Kolkata.
Application numbers from `document_sequences` (rule 11). Polymorphic link to the approval request validated by the service (rule 8).
**Approvals are not a general engine (rule 9): leave becomes new document kinds, which this design asks you to approve.** shadcn only,
`Field`/`FieldLabel`/`FieldError`, light/dark, mobile width; navigation only in `src/constants/nav.js`. **Needs owner approval before building:** the
migration(s), the new document kinds and the small engine extension (touch the approval engine), the new rights / roles (touch authorization). No
new npm package. Tests are written, **not run** until you approve.

## What exists (checked in the code, 2026-11-25)

- **Ledger and credits** (`src/features/leave-balance/`): `leave_balance_entries` with kinds reserved for `DEBIT` / `REVERSAL`; credits start
  **2027-01-01**; the balance is the sum of rows. Migration `0073` is **not applied yet**.
- **Leave masters:** `leave_types` (`is_paid`, `half_day_allowed`, `counts_for_weekly_off`, `gender_restriction`, `doctors_only`), `leave_entitlements`
  (category rules), `holidays` (per institution), `shifts` (`WORK` / `WEEKLY_OFF` / `OTHER_OFF`).
- **Roster:** `rosterReadService.getPublishedDays(employmentId, from, to)` returns published entries only (max range enforced).
- **Attendance:** day status / codes are HR's list (A, P, LWP, ESI, HD, CL, HCL, EL, SL, HSL, ML, HDCL, HDSL, ...); today leave reads `A`.
- **Approval workflow (rebuilt 2026-11-24):** workflows per document kind, organization / department scope, Draft / Published / Retired versions,
  stage types (Approval / Review / Acknowledgement), completion rules (any / all / N), per-stage due days, approver sources `DEPT_HEAD`,
  `DEPT_INCHARGE`, `NAMED_DEPT`, `ROLE`, `PERSON`; inbox, delegations, signatures, execution handlers per kind. **Gaps found for leave:**
  1. the subject loader supported only `subjectType: "employee"` — leave's subject is an application, not an employee;
  2. a stage with **no usable approver is HELD** (waiting for reassign) — there was no "skip", so a **head applying for their own leave** would stall;
  3. no conditional stage — the Director step cannot be "only when needed" (handled by choosing the kind at submit time, see Approaches).

  **Gaps 1 and 2 are built (2026-11-25, `plan-hrm-leave-approval-engine-extensions.md`, migration `0079` not applied):** `services/subjectLoaders.js` (one loader
  per `subjectType`; leave adds `leave_application`), kinds with `moduleSubmits: true` that the owning module starts inside its own transaction with
  `approvalService.start(conn, actor, { documentType, subjectId, payload })`, and a stage flag "skip when nobody can act" (the builder's **Mandatory step** box,
  unticked; never the last stage) that marks a stage `SKIPPED` with its reason. A request keeps `subject_employee_id` / `subject_department_id` (the employee
  and department) apart from `subject_id` (the application), so one employee can have several open leave requests.
- **Users and roles:** `users.person_id` exists; roles `SUPER_ADMIN`, `ADMIN`, `HR_MANAGER` (and `HR_STAFF`) exist; **no Employee self-service role** was
  found in the seeds. The Director is a named person, so no Director role is needed. `employees.is_doctor` already exists. Rights today: `HR.LEAVE.ACCESS / VIEW / PROCESS / ADJUST`.
- **Policy settings already stored:** `hr.leave_max_consecutive_days` (5), `hr.leave_director_above_days` (4), `hr.leave_window_days` (30),
  `hr.leave_window_max_days` (4), `hr.hod_approval_days` (3), `hr.attendance_lock_day` (1), `hr.attendance_lock_time` (18:00). The ON/OFF
  switches of the old design were **never added**.

## Policy -> system map (HR Policy pp. 30-35)

| Policy text | What the system does |
| --- | --- |
| Apply in the HRMS to the HOD, well in advance | Apply screen; request goes to the HOD stage |
| HOD decides within 3 days or by the 1st of next month; HR escalates | Stage due days = `hr.hod_approval_days`; overdue badge and an HR "chase" list (no auto-escalation message until a notification engine exists) |
| No leave without approval; otherwise unauthorised absence | Attendance shows `A` until approved leave exists; marking "unauthorised" stays HR's action (not automated) |
| Emergency: phone sanction, update in HRMS within 1 day of resumption or by the 1st of next month | **Late / provisional application** (see below) |
| Late application needs management approval | Flag `LATE`, decided by HR at the final stage |
| HR sends unapplied / unapproved leaves to HODs daily by 11:00 | "Unapplied leave" list for HODs (needs attendance link) |
| Min half day, max **5** consecutive working days | Max-consecutive rule (switch + number) |
| More than **4** consecutive days -> Directors too | Director rule (switch + number) -> Director variant of the workflow |
| More than 4 days in any **30-day** window -> management approval | 30-day-window rule (switch + two numbers) -> flag `OVER_WINDOW`, HR final |
| ESIC leave: copy of ESIC approval to HR, else unauthorised | ESI leave type applied by the employee; **certificate / approval file required** (file engine) |
| Close all leave before attendance lock (1st, 18:00) | `AFTER_LOCK` is **refused** once the month is locked; before the lock, flag only |
| Leave during notice period needs management approval | **Not built**; listed as an open question |
| CL: 1 day at a time while AL balance exists; otherwise converts to AL | Conversion rule (below) |
| AL: 12 after 12 months, max 24; SL: 12 a year (not ESI); LWP: 12 a year, only after CL and AL are exhausted | Credits already in the ledger; apply checks enforce "LWP only after CL and AL used" and SL certificate |
| SL: second sick leave within 30 days needs a medical certificate | Certificate file required (file engine) |
| Special leave with / without pay at management's discretion | Two leave types **requiring Director**, no balance (`NONE`), any number of days; the draft's second heading means **without pay** (A7) |

## Approaches for approval (chosen: A)

- **A (recommended): leave as two new approval document kinds + a small engine extension.** Kinds `LEAVE` (HOD -> HR) and `LEAVE_DIRECTOR`
  (HOD -> Director -> HR); the leave service picks the kind at submit time from the rules, so there is **no conditional-stage feature in the
  engine**. The engine gets two small, generic extensions: (1) a subject loader for a non-employee subject (`leave_application`), (2) a per-stage
  **"skip when nobody can act"** flag, so the HOD stage is skipped when the applicant is the head (or there is no head) instead of stalling.
  Everything else — inbox, delegation, signatures, due days, reassign, audit — is reused. Cost: a small touch of the shared engine; the existing
  three kinds' tests must pass unchanged.
- **B: leave records its own decision chain** (own steps / actions tables and list). Smallest change to the engine, but a second inbox and a copy of
  approval code; breaks rule 2 and is the least maintainable.
- **C: a general approval engine for all modules.** Rejected: rule 9 says it is deliberately not one; leave needs only what A adds.

Alternative inside A to avoid the engine extension (2): extra kinds for "applicant is head" (`LEAVE_HEAD`, `LEAVE_HEAD_DIRECTOR`). Rejected: four
kinds to keep in sync is worse than one stage flag. If you decline engine changes, this is the fallback.

## Design

### Rules at apply time (`leaveApplicationService.submit`, one transaction)

Lock the employment row (`SELECT ... FOR UPDATE`, the single serialisation point, as in the credits design) -> read the ledger -> compute ->
write application + days -> start the approval -> audit `LEAVE_APPLIED`. Checks in order:

1. **Actor:** the employment belongs to the actor's linked person (SELF), or `HR.LEAVE.APPLY` in scope for someone without a login; employee ACTIVE on
   every day.
2. **Type:** active; the employee's category has an entitlement row (or the type is flagged "no balance, needs Director" — special leaves);
   `min_service_months`; gender; `doctors_only` (needs `employees.is_doctor = 1`, the check box on the employee master). WO / NFH / NO / OHP / CO are not applicable here.
3. **Dates:** `to >= from`; range <= 1 year; half day only if the type allows it and the application is one day; no overlap with another live
   application (the database refuses it too).
4. **Days:** per date — `HOLIDAY` if an active holiday of the employee's institution; else the published roster entry: `WEEKLY_OFF` -> weekly off,
   `OTHER_OFF` -> off, `WORK` -> leave (or half); **no published entry -> leave day, flagged `ROSTER_MISSING`** (the approvers' decision is the
   confirmation). Zero leave days -> refused.
5. **Consecutive run:** leave days plus adjoining pending / approved applications joined only by holidays / weekly offs / offs. Types flagged
   `exempt_from_day_limits` (ML, CNFL, ESI, SLP, SLW by default) are not counted and not limited.
6. **Max rule** (`hr.leave_max_consecutive_rule_enabled` ON): run > `hr.leave_max_consecutive_days` -> refused.
7. **Director rule** (`hr.leave_director_rule_enabled` ON): run > `hr.leave_director_above_days` -> Director needed; a type flagged
   `requires_director` always needs the Director.
8. **30-day window** (`hr.leave_window_rule_enabled` ON): leave days in any `hr.leave_window_days` window containing a day of this request >
   `hr.leave_window_max_days` -> flag `OVER_WINDOW` (HR decides at the final stage).
9. **Late / lock:** past dates submitted after the earlier of (`to_date` + 2 days) and the 1st of next month -> `LATE`; a date in a month whose
   attendance lock has passed -> **refused**.
10. **Balance:** for types with a balance, `available = ledger sum - leave days of pending applications`; leave days <= available, else refused.
11. **LWP:** refused while CL or AL `available` > 0.
12. **CL -> AL conversion** (p. 31-32): while AL balance exists, CL for more than one day, or combined with another leave / weekly off / holiday,
    is counted as AL — only the CL days convert, never the off / holiday days. The screen shows the conversion before sending. With no AL balance,
    no conversion.
13. **Certificates:** SL — a second SL day within 30 days needs a certificate; ESI — the ESIC approval copy is required.
14. The result carries the flags and `needs_director`; the service chooses the document kind (`LEAVE` or `LEAVE_DIRECTOR`).

A **draft** can be saved without checks 5-14; the checks run again at submit.

### Approval, debit, cancellation

- **Workflows:** the Settings -> Approval workflows screens already build them; HR creates `LEAVE` (stage 1 "HOD", approver source `DEPT_HEAD`, skip when
  nobody can act; stage 2 "HR", role `HR_MANAGER`) and `LEAVE_DIRECTOR` (adds a "Director" stage between, approver source **named person**). No workflow created = refused with
  "No workflow created", like probation (the kinds get the "Approval required" switch).
- **Applicant is the head, or the department has no head:** the HOD stage is skipped (reason recorded), the request goes to the next stage. The
  approver-resolver already excludes the applicant's own login, so a head can never approve their own leave.
- **Final approval = HR.** The kind's **execution handler** (`executionHandlers.LEAVE` / `LEAVE_DIRECTOR`) runs right after the final approval commits, in
  its **own retriable transaction** (`executionService.run`, the engine's existing pattern — not inside the decision's transaction): re-lock the
  employment, re-check the balance, write one `DEBIT` row per leave type (after conversion), mark the application APPROVED, audit
  `LEAVE_APPROVED`. If it fails (for example the balance no longer covers the leave) the request stays approved, the failure shows on the existing
  "Approval failures" screen with a readable message, and the application stays PENDING until it is run again. Pending applications **reserve** balance
  (nothing is debited until the handler succeeds).
- **Rejected / returned:** days become inactive; a returned application is edited and sent again as a new request.
- **Withdraw** (pending): by the applicant, no ledger effect. **Cancel an approved leave:** the employee, **before the first leave day**, no
  approval; **after it started, only HR** (`HR.LEAVE.CANCEL`), reason required. One `REVERSAL` row per `DEBIT` row; a reversal into a lapsed cycle
  restores and re-lapses the days (credits design). The HOD sees it in the list.
- **Emergency / provisional leave:** the employee (or HR on their behalf) applies after the fact with "provisional sanction taken from <HOD> on
  <date>" mandatory text; the request is flagged `LATE` and `PROVISIONAL`; HR decides at the final stage. Past the deadline (policy: 1 day after
  resumption or the 1st of next month) it needs management approval -> **Director variant** (proposal).

### Data (new migration(s), each shown to the owner before it is applied)

**`leave_applications`:** `id, campus_id, application_no` (`LV-<year>-<6 digits>`, `document_sequences` type `LEAVE`), `employment_id FK`,
`employee_id FK` (the term at submission), `organization_id`, `department_id` (snapshot on the first day, for scope and the HOD), `leave_type_id FK`
(as applied), `from_date, to_date`, `session ENUM('FULL','FIRST_HALF','SECOND_HALF')`, `leave_days DECIMAL(5,1)`, `reason VARCHAR(500)`,
`status ENUM('DRAFT','PENDING','APPROVED','REJECTED','RETURNED','WITHDRAWN','CANCELLED')`, `needs_director`, `rule_flags SET('OVER_DIRECTOR_DAYS',
'DIRECTOR_TYPE','OVER_WINDOW','LATE','PROVISIONAL','ROSTER_MISSING')`, `certificate_file_id NULL` (file engine), `applied_by`, `approval_request_id NULL`,
`submitted_at, decided_at, cancelled_at, cancelled_by, cancel_reason`, audit columns. Status is the current state; history is the approval actions +
`audit_events`.

**`leave_application_days`:** `application_id FK, leave_date, day_kind ENUM('LEAVE','HALF_LEAVE','HOLIDAY','WEEKLY_OFF','OFF'),
leave_type_id` (after conversion; NULL on non-leave days), `days DECIMAL(2,1)`, `holiday_id NULL`, `roster_shift_id NULL`, `unrostered`,
`counts_for_weekly_off`, `employment_id`, `is_active`, and a generated `active_employment_id` with `UNIQUE (active_employment_id, leave_date)` —
the database refuses two live leaves on one day.

**Leave-type flags:** `exempt_from_day_limits`, `requires_director` (both editable on the leave-type form, `HR.LEAVETYPE.EDIT`, audited).
**Engine:** one nullable boolean on the workflow stage (skip when nobody can act); `subjectType 'leave_application'` loader. **Settings:** the
three ON/OFF switches above (`INSERT IGNORE`, default ON; the policy page shows each switch next to its number, number disabled while the
switch is off), plus `hr.leave_lock_refuse_enabled` (proposal, default ON). **Rights:** new `HR.LEAVE.APPLY` (SELF = for oneself; wider scopes = on
behalf of someone without a login) and `HR.LEAVE.CANCEL` (campus-wide); deciding needs no right (being the stage's approver is what counts).
**Roles:** an `EMPLOYEE` self-service role (LEAVE access / view / apply, SELF scope, roster view SELF) — **needs your decision before the migration is
written**. No Director role: the Director stage names the person(s) (any one of them may decide).

### Attendance link

`dayStatus` / `myAttendanceService` / `teamAttendanceService` / `attendanceReportService` read **approved applications' day rows** and map
`leave_type -> attendance code` (CL, EL for AL, SL, ML, LWP, ESI; half days HCL / HSL / HDCL etc.). A day of approved leave stops reading `A`. **Unauthorised absence (owner: the system marks it, code `UA`):** a working day with no punch, no approved leave, no on-duty and no regularisation shows `A` while it can still be fixed; once the time to apply has passed (see assumption A12) it shows **`UA`**. `UA` is added to the attendance legend; it is **not** payroll (no deduction is made here) and HR can still correct a day by approving a late leave or a regularisation, which turns it back. The
mapping is a master (leave type -> code), not a constant. The unapplied-leave list for HODs is "past working days with no punch, no leave, no
on-duty" for the HOD's department, bounded to the current and previous month.

### Screens (HRM module sidebar, `src/constants/nav.js`)

- **My leave** (`/hr/leave/my`): balance cards, "Apply for leave" sheet with the live preview (day list with holiday / weekly-off / roster shift,
  conversion, the approval steps it will go through, balance after), my applications (paginated, by year), withdraw / cancel before start.
- **Applications** (`/hr/leave/applications`, `HR.LEAVE.VIEW` in scope): filters (status, type, month, "waiting for HOD > N days", "not
  rostered", "late"), apply on behalf, detail with days, flags, approval progress and ledger effect.
- **Department calendar** (`/hr/leave/calendar`): one month, one department, leave and roster offs.
- Approving happens in the existing **approvals inbox**; the request page shows the leave summary and flags. Existing leave balance screens stay.

## Slicing (one plan each, in order)

1. **LR1 — Foundation:** apply `0073`; migration for applications / days, leave-type flags, switches, rights, roles (after decision); engine
   extension (subject loader + skip flag) with the existing document-kind tests unchanged; `LEAVE` / `LEAVE_DIRECTOR` kinds + handlers.
   *Exit: the engine accepts a leave request and skips the HOD stage when the applicant is the head.*
2. **LR2 — Apply and approve:** services for day counting, all checks, submit, approve + debit, reject / return, withdraw, cancel + reversal;
   My leave screen with the live preview. *Exit: apply -> HOD -> HR approves -> balance drops; > 4 days adds the Director; > 5 refused; HOD's own
   leave skips stage 1; the switches change their rules.*
3. **LR3 — Attendance link:** approved leave shows as codes in My attendance, Team attendance and the report.
4. **LR4 — HR / HOD follow-up:** applications list, filters, overdue badge and HR chase list, department calendar, apply on behalf, the 11:00
   unapplied-leave list.
5. **LR5 — Provisional / late handling polish and policy page switches** (if not already folded into LR2).
6. **LR6 — Old leave (opening balances):** bulk screen + Excel import, its own design `design-hrm-leave-opening-balances-bulk.md` (**must be loaded and reconciled before
   2027-01-01**, the accrual start).
Later, same pattern: one-hour permission, on-duty, missed-punch regularisation (each a new document kind, each its own design).

## Tests and gates

Written with each plan, **run only when you approve**. Unit: day counting (holiday, roster weekly off / other off / work / missing, half day),
every apply rule with the switches ON and OFF, exempt types, `requires_director`, CL -> AL conversion, LWP exhaustion, SL / ESI certificate,
kind selection (`LEAVE` vs `LEAVE_DIRECTOR`), late / provisional flags, lock refusal. Integration (`chams_test`): approval of a leave debits once
(and only at the final stage); concurrent submits cannot overspend; cancel writes reversal rows; the overlap key; skip when the applicant is the
head; the existing probation / renewal / profile approval suites unchanged; attendance codes from approved leave. Component: apply sheet preview,
policy switches. E2e: apply -> HOD -> HR -> balance and attendance code; Director path; HOD's own leave; cancel before start; withdraw. Gates:
migrations shown before applying; `npm run lint`; `NODE_ENV=production npm run build`; phase checklist and `Version.MD`.

## Assumptions (my reading; each to be confirmed or corrected)

- **A1** "Employees" in the policy = the five employment categories; eligibility is only by entitlement rows (as in the credits design).
- **A2** The max of 5 is **working days of leave** after holidays / weekly offs, counted across adjoining applications (A10 of the old design).
- **A3** > 4 consecutive days needs the Director, and 5 is allowed with the Director; > 5 is refused (switches allow either to be turned off).
- **A4** The Director is added **only** for the Director rule and `requires_director` types; `OVER_WINDOW`, `LATE`, `ROSTER_MISSING` go to HR's
  final decision, not the Director (the policy says "management approval").
- **A5** Late beyond the policy deadline -> Director variant (proposal; the policy says "management approval").
- **A6** After the attendance lock the system **refuses** the application (the policy says it "does not accept or adjust").
- **A7** Pending applications reserve balance; the debit is posted only at the final approval.
- **A8** The HOD stage uses `DEPT_HEAD` (head set on the department); the incharge source exists but is not used unless HR's workflow says so.
- **A9** Half days: one half-day leave per date, only on a one-day application.
- **A10** The 5-day cap and the 30-day window ignore leave types flagged `exempt_from_day_limits`.
- **A11** The department of the application is the one active on the first leave day.
- **A12** (for `UA`) A day turns from `A` to `UA` when the time to apply has passed: **the day after the leave day plus one more day, or the 1st of the next month, whichever is earlier** (the policy's one-day-after-resumption / first-of-next-month rule). Before that the day stays `A`. To confirm.

## Left to the builder

Column widths, sheet / dialog layout, exact messages, info-dialog wording, the leave-type -> attendance-code master layout, fixtures, the constants
naming CL / AL / LWP / SL. A rule that needs a new column goes back to the owner.

## Questions for the owner (every question asked, with a simple example)

Owner's standing request (2026-11-25): **every question is recorded here and in `open-questions.md`, with an example in simple English.**

### Answered

| # | Question | Example (simple English) | Answer |
| --- | --- | --- | --- |
| A1 | Is Integliqo (the system used today) to be copied, or only a reference? | Integliqo shows leave as codes like CL, EL, SL on a sheet. Do we copy its screens and rules, or only look at it? | **Reference only.** Nothing is copied from it. |
| A2 | May the approval engine get two small extensions? | Dr. Mary is head of Radiology and applies for leave. The "head approves" step has nobody (she cannot approve herself). Without the extension the request is stuck until HR fixes it by hand; with it, the step is skipped and the request goes to HR. Also, Anil can have two leave requests open at the same time. | **Yes** (2026-11-25). Built; migration `0079` applied. |
| A3 | Is the Director a role or a named person? | "Director" can be a role that anyone can be given, or two or three named people. | **A named person.** No Director role. |
| A4 | How do we know someone is a doctor (for doctors-only leave such as conference leave)? | Dr. Mary may attend a conference; a nurse may not. | **The existing "Is doctor" check box** on the employee master. |
| A5 | Create an **Employee** self-service role? | Anil is a nurse with a login. With the role he sees only his own balance, applies for his own leave and sees his own attendance. | **Yes** (owner accepted the recommendation, 2026-11-25). One role "Employee", given when HR creates the login; own records only. |
| A6 | May **HR Manager** cancel an approved leave after it has started? | Meera's leave started on Monday; she is called back on Tuesday. HR cancels the remaining days and her balance is restored. | **Yes** (2026-11-25). HR Manager holds `HR.LEAVE.CANCEL`, campus-wide. |
| A7 | **Special leave with pay / without pay** (the draft repeats "with pay" under both headings) | Ravi's father passes away; management allows 10 days. With pay: full salary. Without pay: no salary for those days. Neither uses CL or AL. | **The second means "without pay"** (owner confirmed, 2026-11-25). Both need the Director, have no balance, any number of days. HR to correct the policy text. |
| A8 | **Notice-period leave:** build now or later? | Meera resigns on 1 March (30 days notice, last day 30 March). She takes 5 days leave: with management approval her last day moves to 4 April. | **Later** (owner accepted the recommendation, 2026-11-25): the notice start / end dates must be recorded on the employee first. HR watches it by hand until then. |
| A9 | **Unauthorised absence:** should the system mark it, or HR? | Anil is absent three days and never applied for leave. | **The system marks it, with the code `UA`** (owner, 2026-11-25). See "Attendance link" for when `A` becomes `UA`. |

### Still open

| # | Question | Example (simple English) | Owner's reply and my suggestion |
| --- | --- | --- | --- |
| Q5 | **Go-live timing** | Leave credits start on **1 January 2027**. Option 1: staff apply in the new system from 1 January, Integliqo runs beside it until the balances match. Option 2: start earlier, after loading opening balances from the old data. | Owner: "not planned, maybe 1 January 2027". **Treated as Option 1, not fixed.** Opening balances must still be loaded and checked before the day we start. |
| Q6 | **Who approves a one-hour permission** (later slice) | Nurse Anil wants to leave one hour early on Thursday. Who says yes? | Owner: "incharge, if not HOD". **My reading, please confirm:** the department **incharge** approves; if the department has no incharge, the **HOD** approves. (The approval builder already has both choices, so no new field is needed.) |

## Approaches summary

| | Approval path | Engine change | Duplicates code | Chosen |
| --- | --- | --- | --- | --- |
| A | Two new document kinds, service picks the kind | 2 small extensions | No | **Yes (recommended)** |
| B | Leave's own chain and inbox | None | Yes | No |
| C | General approval engine | Large | No | No |
