# Design — Leave applications, balances and approval (first leave slice on the new masters)

> **Superseded 2026-11-25** by [`design-hrm-leave-requests-and-approval.md`](./design-hrm-leave-requests-and-approval.md) (apply / approval / debit / attendance
> link on the rebuilt approval workflow). Kept for history; ledger and accrual parts were built as `design-hrm-leave-credits-and-balances.md`.

> **Note 2026-11-23:** this design relies on the approval / workflow engine, which was **removed** (owner decision). Every approval, delegation,
> escalation and inbox step described below needs a new design before it is built; read those parts as history.

Status: **design only, owner decisions of 2026-11-22 folded in; awaiting answers to the remaining questions and approval** · 2026-11-22 ·
Nothing is built, migrated or committed until it is approved.
Builds on: leave and attendance masters (`design-hrm-leave-attendance-masters.md`, migrations `0052` + `0053`), **the shift roster
(`design-hrm-shift-roster.md`, slice R1 is a prerequisite of L3)**, the approval engine M3a (`phase-1-m3a-approval-engine.md`, migration `0033`),
employments and terms (`0044`), person profiles (`0048`, gender), person sensitive data (`0050`, ESI status), the HR worker
(`design-hr-automation.md`), data scopes (`src/lib/auth/scope.js`), user administration and password delivery (`src/features/user`,
`src/features/auth/services/passwordService.js`, `src/lib/sms/sms-sender.js`, `src/lib/mail/mailer.js`).
Source of the rules: HR Policy - TMC Draft 2, pp. 30-35 (`design_templates/hr_Policy/`) — a **draft**; every number is read from a setting or
an entitlement row, never hard-coded. Owner decisions (a)-(c) of 2026-11-22 are marked **[owner]**; the second set of 2026-11-22 is
**[owner 2]** and listed next.

## Owner decisions 2026-11-22, second set (binding)

| # | Decision | Where it lands |
| --- | --- | --- |
| D1 | Approval chain = **department head -> Director -> HR; HR gives the final approval** | Workflow `HR_LEAVE`, 3 steps (L2 / L3) |
| D2 | The **Director step applies only when a rule requires it**: more than `hr.leave_director_above_days` consecutive days, and ESI / special leaves — not on every request (**assumption A17, to confirm**) | Condition `LEAVE_NEEDS_DIRECTOR`; new leave-type flag `requires_director` |
| D3 | Applicant **is** the department head -> the head step is **skipped** (next applicable step, else HR) | Subject resolver returns "skip" |
| D4 | Department has **no head** -> the **parent department's head** decides, else HR | Subject resolver (A18) |
| D5 | A new **Director** role; rights: approve leave, nothing else | Migration L2 / L3 |
| D6 | Employees apply **themselves** for ESI leave and both special leaves (not HR-entered) | Check 2 below; old Q3 closed |
| D7 | **One-hour permission** = an application type approved by the HOD / incharge / immediate incharge — a later small slice after leave | Slice L6 |
| D8 | Leave-type flag **`exempt_from_day_limits`** accepted (seed ON: ML, CNFL, ESI, SLP, SLW); the **30-day-window rule gets its own ON/OFF switch** | Migration L1, checks 5-8 |
| D9 | **Cancellation:** the employee may cancel their own approved leave **before it starts** (no approval); after start **only HR** | Cancel section |
| D10 | Doctor switch on **`employments.is_doctor`** | L1 (as designed) |
| D11 | ESI flag read **only** from `person_sensitive.esi_status` | Accrual (as designed) |
| D12 | Accrual starts **2027-01-01** (`hr.leave_accrual_start_date` = `2027-01-01`) | L1 seed |
| D13 | Opening balances from the **legacy import (L5)** with HR manual exceptions (OPENING / ADJUSTMENT rows) | L5 before 2027-01-01 |
| D14 | Weekly offs inside a leave range come from the **roster** (the "applicant marks them" idea is dropped); no roster row for a date -> the roster design's fallback | Check 4; roster R1 prerequisite |
| D15 | **New:** HR action **"Create login for employee"**: creates the user linked to the person (`users.person_id`), delivers the initial password by SMS or e-mail, change forced at first login, own right, audited, the password never shown or logged | L1, part (a) |

## Intent and why

The masters say which leave exists and who earns how much. Nothing yet lets an employee ask for leave, nobody can see a balance, and the
HOD cannot approve in the HRMS — which the policy requires ("employees do not proceed on leave unless the leave has been formally approved
in the HRMS by the concerned HOD or directors"). This slice makes leave real end to end: logins for employees, balances that accrue by the
entitlement rules, an application, its approval (HOD -> Director when required -> HR final), cancellation, and the views HR and HODs need to
keep the policy's deadlines.

## Goals

1. **Employee logins:** HR creates a login for an employee in one action, linked to the person; the employee changes the password at first sign-in.
2. **Balances** per employment and leave type, from an **append-only ledger** (credit, debit, reversal, lapse, carry-forward, opening,
   adjustment). A correction is a new row. Balance = sum of the rows; nothing is overwritten.
3. **Accrual** from `leave_entitlements` (credit_mode MONTHLY / ON_COMPLETION / YEARLY / PER_OCCASION / NONE, `min_service_months`,
   `max_balance`, `lapses_at_year_end`, `excludes_esi`), on the employee's **service year** (policy: "every 12 months of continuous service";
   "the date of entry into service is considered the first day of a month"), from **2027-01-01 [owner 2]**. Idempotent.
4. **Apply**: leave type, from / to, half day where the type allows it, reason; the screen shows the days counted, the balance after, and
   which approvals it will need **before** it is sent.
5. **Day counting** that skips holidays of the employee's institution (`holidays` + `holiday_organizations`: no rows = all institutions) and
   **weekly offs from the published roster [owner 2]**, with the roster's fallback for unrostered dates; keeps `counts_for_weekly_off` on each day
   for the later attendance module.
6. **Policy rules** enforced on the server: eligibility (category, service, gender **[owner]**, doctor **[owner]**), half day, overlap,
   balance, CL->AL conversion, LWP only after CL and AL are used, SL certificate, the **three day-limit rules with ON/OFF switches [owner, owner 2]**
   (max consecutive, director days, 30-day window), types exempt from the limits **[owner 2]**, late applications and the attendance lock.
7. **Approval** HOD -> Director (only when a rule requires it) -> **HR (final)** **[owner 2]**, through the shared approval engine, one
   transaction with the debit and the audit row.
8. **Cancel / withdraw** with reversal rows; **HR and HOD views**; every change audited; every list paginated and bounded by date.

## Non-goals / anti-goals

- **Not in this slice:** attendance, punches, shift allocation (the roster is its own design); weekly-off eligibility ("five days of work") and
  compensatory week off; national/festival holiday eligibility (30-of-90 and 7-day rules — attendance/payroll); missed-punch regularization,
  on duty, compensatory off, night off (other request types, later slices on the same engine); **one-hour permission is slice L6** (after L4);
  payroll and LOP deduction; unauthorized-absence marking and the "break in service after 8 days" rule; notice-period leave rules;
  e-mail / bell reminders and escalation (M3b); the daily 11:00 "unapplied leave" report to HODs (needs attendance); delegation /
  out-of-office; partial cancellation (shortening an approved leave); bulk login creation for all staff (one at a time in L1; a bulk run is a
  later runbook if wanted); mobile app.
- **Anti-goals:** a number from the policy written in code; a balance column updated in place as the source of truth; a ledger row updated or
  deleted; a second approval inbox; an approver who is the applicant or the person on leave; a leave list without a date bound; a leave type
  matched by name or code in a service rule (rules read the flags and entitlement rows; the only code-based reads are CL, AL, LWP and SL for the
  conversion / exhaustion / certificate rules, through constants); **a password shown on screen, written to a log, an audit row, an error
  message or a notification other than the one delivery message**; weekly offs typed by the applicant.

## Constraints

CLAUDE.md rules 1-17. Layering Server Action -> service -> repository; one `withTransaction()` per write with `auditService.record()` inside
it; append-only ledger and approval history (rule 7); `DECIMAL` for days; dates as `DATE`, timestamps UTC `DATETIME(3)`, campus day in
Asia/Kolkata; document numbers from `document_sequences` (rule 11); polymorphic approval link validated by the service (rule 8); workflows
as data with the version pinned (rule 9). Rights `HR.LEAVE.*` with data scope (SELF / DEPARTMENT / ORGANIZATION / CAMPUS). shadcn only,
`Field`/`FieldLabel`/`FieldError`, light/dark, mobile width; navigation in `src/constants/nav.js` (HRM module sidebar). **Schema changes, the
user <-> person link and the HR login action touch auth: each migration and the login action are shown to the owner before they are applied /
built (CLAUDE.md "touching auth").** No new npm package. Tests written, run only when approved.

## What already exists (checked in the code, 2026-11-22)

- **The approval engine is built, not deferred:** M3a (`src/features/approval/`, migration `0033`, status "built 2026-11-19, migration not
  yet applied") gives sequential steps, approver = a named user or anyone in a role (`workflow_steps.approver_type ENUM('USER','ROLE')`), a
  pinned workflow version, append-only `approval_actions`, no self-approval, an inbox at `/approvals`, a subject registry (`subjects.js`) and an
  `onFinished` callback in the decision's transaction. It does **not** have: an approver resolved from the record (the applicant's HOD), a step
  that applies only when a condition holds, a step skipped because nobody may decide it, or a way to exclude anyone other than the sender.
- `departments.head_user_id` (a login user) is the only HOD fact; `departments.parent_department_id` gives the parent. **No incharge or
  reporting-manager field exists** in the schema. Roles today: `SUPER_ADMIN`, `ADMIN`, `VIEWER` only — **no Director and no HR role**.
- **No user <-> employee link:** `users.person_id` does not exist yet. `persons` has `mobile_no` and `email`.
- **User creation** (`userService.create`, `USER.ADD` + `ROLE.EDIT` per campus): hashes a temporary password (peppered Argon2id), policy check,
  password history, `must_change_password`, audit `CREATE` without the password, optional **set-password link by e-mail**
  (`passwordService.issueAdminLink`: one-time INVITE token, `authConfig.inviteTokenHours`, audit `PASSWORD_RESET_BY_ADMIN`).
  `userService.setTemporaryPassword` exists for people without a mailbox. `src/features/user/lib/generate-password.js` makes a 14-character
  password from a cryptographic source.
- **SMS** (`src/lib/sms/sms-sender.js`): `sendOtpSms` only — the SAP Teleservices gateway sends a **DLT-registered template** (`SMS_TEMPLATE_ID`,
  `SMS_OTP_MESSAGE` with `{otp}`); a mock driver for tests. **There is no template for a login / password message**, so SMS delivery of a password
  needs a second registered template (Q3). The gateway URL carries the account password, so the sender already never logs the URL.
- ESI coverage is `person_sensitive.esi_status` (a 0/1 flag in the restricted table; the number itself is encrypted).
- `hrPolicyService` stores switches as "1"/"0" (`SWITCHES` set) and already holds `hr.leave_max_consecutive_days` 5,
  `hr.leave_director_above_days` 4, `hr.leave_window_days` 30, `hr.leave_window_max_days` 4, `hr.hod_approval_days` 3,
  `hr.attendance_lock_day` 1, `hr.attendance_lock_time` 18:00.
- No roster yet: designed in `design-hrm-shift-roster.md`; leave reads it through `rosterReadService.getWeeklyOffDays`.

## Approaches for approval (owner asked for an honest comparison — decision (c))

| | What it is | Cost now | Cost later | Risks |
| --- | --- | --- | --- | --- |
| **A** | Leave keeps its own approval chain (its own steps / actions tables and its own "waiting for me" list) | ~1 plan of approval code that duplicates M3a | Every next module either copies it or waits for B anyway | Two inboxes; breaks CLAUDE.md rule 2 |
| **B (recommended)** | **Extend the existing M3a engine** with what leave needs, and connect leave as its second subject | ~1 plan (the engine part): one migration on the approval tables, engine service + workflow editor changes, document-flow regression | None for leave; the same features serve regularization, one-hour permission and shift-change approvals | Touches a shared engine used by documents → the document approval tests must pass unchanged; `0033` must be applied first |
| **C** | Leave records the decision with a fixed chain in code | Smallest now (~½ plan) | A data migration later; a change of authority is a release | The chain is the policy's least settled part |

**Recommendation: B.** What is left in the engine is small and generic:

1. **Approver resolved by the subject:** `workflow_steps.approver_type` gains `'SUBJECT'` with `approver_key` (e.g. `DEPARTMENT_HEAD`); the
   subject registry entry supplies `resolveApprovers(conn, subjectId, key) -> { userIds } | { skip: true, reason }`.
2. **Condition on a step:** `workflow_steps.condition_key` NULL (always) or a key the subject evaluates at start:
   `evaluate(conn, subjectId, key) -> { applies, reason }` (leave: `LEAVE_NEEDS_DIRECTOR`). Not a rule language — keys are code-registered,
   their numbers are settings.
3. **Skipped steps [owner 2]:** a step that does not apply (condition false) or whose resolver says `skip` is recorded as not applying, with its
   reason, and the request moves to the next applicable step. A request in which no step applies is refused at start (configuration error) —
   for leave this cannot happen, because the HR step always applies.
4. **Snapshot per request:** new append-only `approval_request_steps` (request, step_no, name, resolved approver users / role, applies, reason).
   Written once at start; `decide()` and the inbox read the snapshot, so a later HOD change or settings change does not move a running request
   (rule 9). The document subject keeps working: its steps snapshot 1:1.
5. **Excluded deciders:** the subject may name more users who may not decide (leave: the user linked to the employee on leave, as well as the
   sender — HR may apply on someone's behalf). A ROLE step whose only holders are excluded stays open for another holder; the HR list shows it.

## Design

### Employee login and link (slice L1, part a) **[owner 2, D15]**

**`users.person_id`** BIGINT NULL, UNIQUE, FK `persons.id`. Set in two ways, both audited:
- **HR action "Create login for employee"** on the employee page (`employeeLoginService.createLogin(actor, employmentId, { channel })`,
  channel `SMS` or `EMAIL`):
  1. Right **`HR.EMPLOYEE.LOGIN`** (new) held **campus-wide** (not scoped: creating sign-in identities is an access decision), plus
     `HR.EMPLOYEE.VIEW` for the employee. It does **not** need `USER.ADD` / `ROLE.EDIT`, so it may do only this: create an ACTIVE user with
     the fixed base role of Q4 at the employee's campus — never another role, never sensitive access, never a 2FA switch.
  2. Refused when the person already has a linked user ("This employee already has a login: <username>"), the employment is not live, or the
     chosen channel has no address on the person (`persons.mobile_no` / `persons.email`).
  3. Username per Q4 (proposal: the Emp No, unique); display name and e-mail / mobile copied from the person; `must_change_password = 1`.
  4. Password: generated **on the server** with the same character rules as `generate-password.js` (a server copy using `node:crypto`), checked
     with `validatePasswordPolicy`, hashed with `hashPassword` (peppered Argon2id), written to `password_history`. One transaction: insert user,
     set `person_id`, insert the role assignment, audit `CREATE` on `users` (username, linked person id, channel, masked mobile / e-mail — no
     password) and `USER_PERSON_LINKED`. The plaintext lives only in memory for the delivery call and is never returned to the browser.
  5. Delivery **after** commit (a send failure must not undo the account, as `userService.create` does): **E-mail** — reuse
     `passwordService.issueAdminLink(..., { sendEmail: true })` with the person's e-mail: a one-time set-password link instead of a password
     (recommended: no password in a mailbox; the user sets it and is not forced again) — Q3. **SMS** — a new `sendTemplateSms({ mobile,
     templateKey, values })` in `sms-sender.js` (generalising `sendOtpSms`; same drivers, same "never log the URL" rule) with a second
     DLT-registered template `SMS_LOGIN_MESSAGE` / `SMS_LOGIN_TEMPLATE_ID` (`{username}`, `{password}`) — Q3; the mock driver keeps the message
     for e2e only and stays refused in production. `.env.example` gains the two keys.
  6. On a delivery failure the screen says "Login created but the message could not be sent" and offers **Resend**, which issues a **new**
     password (or link) — audit `PASSWORD_RESET_BY_ADMIN`; the old one is never re-sent (it is not stored).
  7. Login rate limiting, lockout, sessions and 2FA apply unchanged (`MFA_REQUIRED_ROLES` does not include the base role).
- **Administrator link** of an existing user: "Linked employee" picker on the user form (`USER.EDIT` campus-wide), audited
  `USER_PERSON_LINKED` / `USER_PERSON_UNLINKED`.
- Gives "my leave", "my roster" and the SELF scope (`ownerUserId` = the user linked to the employment's person).

**`employments.is_doctor`** TINYINT(1) NOT NULL DEFAULT 0 **[owner (a), confirmed owner 2 D10]**. On the **employment**: survives renewals and
conversions; a rehire is a new employment that HR ticks again. Shown as a **Doctor** switch on the employee edit page. Right: `HR.EMPLOYEE.EDIT`
held **campus-wide**, and nobody changes the switch on the employment linked to their own user. Audit `EMPLOYEE_DOCTOR_FLAG_CHANGED` with
old/new value, same transaction. Enforced at apply: a `doctors_only` leave type needs `is_doctor = 1`.

**Gender [owner (a)]:** `person_profiles.gender`. `gender_restriction = FEMALE` needs `FEMALE`; `MALE` needs `MALE`; a missing gender or `OTHER`
is refused for a restricted type with "Gender is not recorded on the profile — ask HR" (A7).

### Data (new; one migration per plan, each shown to the owner before applying)

**`leave_types` gains two flags [owner 2]:** `exempt_from_day_limits` TINYINT(1) DEFAULT 0 (seed ON for ML, CNFL, ESI, SLP, SLW — not counted
in and not limited by the max-consecutive, director-days and 30-day-window rules) and `requires_director` TINYINT(1) DEFAULT 0 (seed ON for ESI,
SLP, SLW — the Director step always applies to this type, D2). Both editable on the leave-type form (`HR.LEAVETYPE.EDIT`), audited.

**`leave_balance_entries`** (append-only, never updated or deleted):
`id, campus_id, employment_id FK, leave_type_id FK, cycle_start DATE` (the service-year start the row belongs to; NULL for types that never
lapse), `entry_kind ENUM('OPENING','CREDIT','DEBIT','REVERSAL','LAPSE','CARRY_FORWARD','ADJUSTMENT')`, `days DECIMAL(5,1)` signed,
`effective_on DATE`, `leave_application_id NULL FK`, `reverses_entry_id NULL FK` (self), `credit_key VARCHAR(40) NULL`
(`M:<cycle_start>:<n>` monthly, `Y:<cycle_start>` yearly / on completion, `L:<cycle_start>` lapse, `O:<source>` opening), `note VARCHAR(200) NULL`
(required for ADJUSTMENT and OPENING), `created_at, created_by`. UNIQUE (`employment_id, leave_type_id, entry_kind, credit_key`); INDEX
(`employment_id, leave_type_id, effective_on`). No balance table: a write locks the **employment row** (`SELECT ... FOR UPDATE`) as the single
serialization point, then sums the ledger.

**`leave_applications`:** `id, campus_id, application_no` (`LV-<year>-<6 digits>` from `document_sequences`, type `LEAVE`), `employment_id FK`,
`employee_id FK` (the term at submission), `organization_id`, `department_id` (snapshot of the assignment on the first day — used for scope
and the HOD), `leave_type_id FK` (as applied), `from_date, to_date DATE`, `session ENUM('FULL','FIRST_HALF','SECOND_HALF')` (half day only on
a one-day application, A9), `leave_days DECIMAL(5,1)`, `reason VARCHAR(500)`, `status ENUM('DRAFT','PENDING','APPROVED','REJECTED','RETURNED',
'WITHDRAWN','CANCELLED')`, `needs_director TINYINT`, `rule_flags SET('OVER_DIRECTOR_DAYS','DIRECTOR_TYPE','OVER_WINDOW','LATE','AFTER_LOCK',
'ROSTER_MISSING')`, `certificate_file_id NULL` (file engine), `applied_by` (user), `submitted_at, decided_at, cancelled_at, cancelled_by,
cancel_reason`, audit columns. The status column is the current state; its history is `approval_actions` + `audit_events`.

**`leave_application_days`:** `application_id FK, leave_date DATE, day_kind ENUM('LEAVE','HALF_LEAVE','HOLIDAY','WEEKLY_OFF','OFF')` (`OFF` = a
rostered `OTHER_OFF` shift, roster R-A6 / Q4 there), `leave_type_id FK` (after CL->AL conversion; NULL on non-leave days), `days DECIMAL(2,1)`,
`holiday_id NULL`, `roster_shift_id NULL` (the published roster entry read at submission, for the record), `unrostered TINYINT` (no published
entry — counted by the fallback), `counts_for_weekly_off TINYINT`, `employment_id, is_active TINYINT, active_employment_id` generated
`IF(is_active, employment_id, NULL)` with UNIQUE (`active_employment_id, leave_date`) — the database refuses two live leaves on one day.

> **Replaced (2026-11-23):** the "plan L2" engine extension below is superseded by approval engine v2
> ([`design-approval-engine-v2.md`](./design-approval-engine-v2.md) §11, [`plan-approval-engine-v2.md`](./plan-approval-engine-v2.md)): AW1
> (applied) gives `DEPARTMENT_HEAD` with `head_fallback`, `DYNAMIC` resolvers, `condition_json` over the subject's fields, `SKIPPED` with a
> reason, `excludedUsers`, and `approval_request_steps` + `approval_assignments`; AW2 gives the builder to configure `HR_LEAVE` and the
> preview API (`workflowService.preview`) for the apply sheet. The `DIRECTOR` / `HR_OFFICER` roles, the `HR_LEAVE` seed and
> `leaveApprovalSubject` stay in leave L3. The text below is kept for history only.

**Approval engine (plan L2, superseded — see above):** `workflow_steps` + `approver_type 'SUBJECT'`, `approver_key VARCHAR(40) NULL`, `condition_key VARCHAR(40) NULL`
(check constraint updated); new `approval_request_steps`. **Seed workflow `HR_LEAVE` per campus [owner 2]:** step 1 "Head of department"
(SUBJECT `DEPARTMENT_HEAD`), step 2 "Director" (ROLE `DIRECTOR`, condition `LEAVE_NEEDS_DIRECTOR`), step 3 "HR" (ROLE per Q1, always —
final approval). New system role **`DIRECTOR`** ("Director") **[owner 2, D5]** with **no permissions**: deciding needs no right (being a holder
of the step's role is what counts), and the request page shows the leave summary to the step's approvers through the subject's `summary`
callback without `HR.LEAVE.VIEW` (the builder checks that `/approvals` is not gated by a right the Director lacks; if it is, the Director gets
only that menu right).

**Settings [owner (b), owner 2]:** new `app_settings` keys (`INSERT IGNORE`): `hr.leave_director_rule_enabled` '1',
`hr.leave_max_consecutive_rule_enabled` '1', **`hr.leave_window_rule_enabled` '1' [owner 2, D8]**, **`hr.leave_accrual_start_date` '2027-01-01'
[owner 2, D12]**. `hrPolicyService`: new `KEYS`, the three switches in `SWITCHES`, `POLICY_DEFAULTS` true (note: `parse()` falls back to the
default, so a missing row means ON — the comment "switches default to off" must be corrected). `hrPolicySchema` gains the booleans, the date,
and one cross-check **only when both the director and max switches are on**: `leaveDirectorAboveDays < leaveMaxConsecutiveDays`. Policy page: each
switch sits next to its number(s), number fields disabled (value kept) while the switch is off. Audit as today (`SETTINGS_UPDATED`).

**Rights** (migration, given to SUPER_ADMIN and ADMIN campus-wide; the base role per Q4):
`HR.EMPLOYEE.LOGIN` (create / resend an employee login; campus-wide only) · `HR.LEAVE.ACCESS` · `HR.LEAVE.VIEW` (applications, balances, ledger in
scope; SELF = own via `users.person_id`) · `HR.LEAVE.APPLY` (SELF = for oneself; DEPARTMENT / ORGANIZATION / CAMPUS = on behalf of someone in
scope, kept for staff without a login) · `HR.LEAVE.CANCEL` (cancel an approved leave **after it has started**, or someone else's — **campus-wide
only [owner 2, D9]**) · `HR.LEAVE.ADJUST` (opening and adjustment rows; campus-wide only). Deciding needs no right.

### Accrual (pure functions in `src/features/leave/rules/accrual.js`, plus one posting service)

- **Service clock:** the employment's `started_on`. Service month *k* starts on `started_on + k months`. Service year *n* = months 12n ... 12n+11;
  `cycle_start` = its first day.
- **Which rule applies:** on each credit date, the entitlement row of the **category of the term active on that date** (A3). No row -> no credit.
- **min_service_months:** no credit before that many service months; for **ON_COMPLETION** the months are counted only over terms whose
  category has an entitlement row for the type (A4).
- **MONTHLY:** at the start of each service month, credit so that the cycle total after month *k* is `round_to_half(days_per_year x k / 12)` (A5).
- **ON_COMPLETION:** `days_per_year` at each completed service year once `min_service_months` is met.
- **YEARLY:** `days_per_year` at the start of each service year (CNFL: 7).
- **PER_OCCASION:** no ledger rows; one application may not exceed `days_per_year` (ML: 180). No limit on occasions (A6).
- **NONE:** no credit; usable only with an OPENING / CARRY_FORWARD / ADJUSTMENT balance (post-retirement AL).
- **max_balance:** a credit is cut to what fits under the cap; the row records the actual days and the note "capped at N".
- **lapses_at_year_end:** at the end of the cycle a LAPSE row removes that cycle's remaining positive balance (A2).
- **excludes_esi [owner 2, D11]:** no credit on a date the person's `person_sensitive.esi_status` = 1. The leave service reads **only that
  flag**, server-side, never shows it, never puts it in audit or logs.
- **Post-retirement carry-forward:** a `CARRY_FORWARD` row when a new employment of the same person follows a RETIRED one (A12).
- **Start date [owner 2, D12]:** nothing is posted for a date before `hr.leave_accrual_start_date` (2027-01-01). The balance on that day comes
  from **OPENING rows loaded by the legacy import L5**, plus HR's manual OPENING / ADJUSTMENT rows for exceptions **[owner 2, D13]**. A service
  cycle that started before 2027-01-01 continues: credits after the start date use the cycle's position (e.g. month 7 of a cycle credits month
  7), and the OPENING row is the balance **as of** 2026-12-31 (A19).
- **Posting:** `leaveAccrualService.postDue(conn, employmentId, today)` posts every due credit / lapse up to today (idempotent). Called by a step of
  the HR daily worker job and at the start of every apply / approve transaction for that one employment.

### Applying (`leaveApplicationService.submit`, one transaction)

Lock the employment row -> `postDue` -> compute -> write application + days -> `approvalService.start` -> audit `LEAVE_APPLIED`. Checks, in order:

1. Actor: SELF (the employment belongs to the actor's linked person) or APPLY in scope for that employee; employee ACTIVE on every day.
2. Type active; entitlement row for the employee's category; `min_service_months` met; gender; doctor. **Every type with an entitlement row
   may be applied for by the employee themselves, including ESI, SLP and SLW [owner 2, D6]**; WO, NFH, NO, OHP, CO are not leave applications
   (roster / other request types) and are hidden from the type list. (ESI / SLP / SLW have no entitlement rows today: they need a row per
   category — `NONE` / `PER_OCCASION` — or a rule "no row = applicable without balance"; A20.)
3. Dates: `to >= from`; range <= 1 year; half day only if `half_day_allowed` and a one-day application; no overlap (unique key backs it).
4. **Days [owner 2, D14]:** for each date — HOLIDAY if an active holiday of the campus applies to the employee's institution on that date;
   else read **`rosterReadService.getWeeklyOffDays(conn, employmentId, from, to)`** (published entries only): `WEEKLY_OFF` shift -> WEEKLY_OFF,
   `OTHER_OFF` shift -> OFF, `WORK` shift -> LEAVE / HALF_LEAVE; **no published entry -> LEAVE (calendar day) with `unrostered = 1` and flag
   `ROSTER_MISSING`** (the roster design's fallback: the approvers' decision is the confirmation; a later correction is HR's cancel-and-reapply or
   a ledger adjustment). `leave_days` = sum of LEAVE (1.0) and HALF_LEAVE (0.5). Zero leave days -> refused.
5. **Consecutive run:** `leave_days` plus the leave days of PENDING / APPROVED applications of the same employment that touch this one with only
   holidays / weekly offs / offs between (A10). Types with **`exempt_from_day_limits`** are neither counted nor limited **[owner 2, D8]**.
6. **Max rule:** if `hr.leave_max_consecutive_rule_enabled` and run > `hr.leave_max_consecutive_days` -> **refused**.
7. **Director rules [owner 2, D2]:** if `hr.leave_director_rule_enabled` and run > `hr.leave_director_above_days` -> flag `OVER_DIRECTOR_DAYS`;
   if the type has `requires_director` -> flag `DIRECTOR_TYPE` (independent of the switch and of the exemption).
8. **30-day window:** if **`hr.leave_window_rule_enabled` [owner 2]**: leave days (PENDING + APPROVED, non-exempt types) in any
   `hr.leave_window_days` window that contains a day of this application > `hr.leave_window_max_days` -> flag `OVER_WINDOW`.
9. **Late / lock:** past-dated and submitted after the earlier of (`to_date` + 2 days) and the 1st of the next month -> `LATE` (A13); a date in a
   month whose attendance lock has passed -> `AFTER_LOCK`.
10. **Balance:** for types with accrual, `available = ledger sum - leave days of PENDING applications`; leave days <= available, else refused.
11. **LWP:** refused while CL or AL `available` > 0.
12. **CL -> AL conversion** (p. 31-32), as before (holidays, weekly offs and offs are never converted). The form shows the conversion.
13. **SL certificate:** a second SL day within 30 days of a previous SL day needs a certificate file (file engine).
14. `needs_director` = `OVER_DIRECTOR_DAYS` or `DIRECTOR_TYPE` **only** (A17). `OVER_WINDOW`, `LATE`, `AFTER_LOCK` and `ROSTER_MISSING` are shown to
    every approver and decided by **HR at the final step** — unless the owner says they also need the Director (Q2).

A DRAFT can be saved without checks 5-14; checks run again at submit.

### Approval, debit, cancellation

- `leaveApprovalSubject` (registered in `subjects.js`, code `hr:leave_application`):
  - **`resolveApprovers(DEPARTMENT_HEAD)` [owner 2, D3/D4]:** the application's `department_id` -> its `head_user_id`. If there is **no head**,
    the **parent department's** head (one level, A18). If the resolved head **is the applicant / the employee on leave** -> `skip` (reason
    `APPLICANT_IS_HEAD`) and the request goes to the next applicable step (Director when required, else HR). No head and no parent head ->
    `skip` (reason `NO_HEAD`) -> next step. A head whose user is disabled counts as no head.
  - `evaluate(LEAVE_NEEDS_DIRECTOR)` from `needs_director`.
  - HR step: always applies; it is the **final** approval — the leave is APPROVED only when HR approves **[owner 2, D1]**.
  - Excluded deciders = the user linked to the employee (and the sender). An HR officer's own leave is decided by another HR role holder.
  - `summary` = employee, type (and conversion), dates, leave days per kind, unrostered dates, flags, balance after.
  - `onFinished`: **APPROVED** -> `postDue`, re-check the balance under the employment lock, one DEBIT row per leave type, status APPROVED, audit
    `LEAVE_APPROVED`; if the balance no longer covers it, the decision is refused and rolled back. **REJECTED** / **RETURNED** /
    **CANCELLED** (withdraw) as before (days inactive; RETURNED is edited and sent again as a new request).
- **Cancel an approved leave [owner 2, D9]** (`leaveApplicationService.cancel`): the **employee themselves** (SELF via the linked user) before the
  first leave day, **no approval**, reason optional; **after it has started**, only **HR** (`HR.LEAVE.CANCEL`, campus-wide), reason required. One
  REVERSAL row per DEBIT row, days inactive, status CANCELLED, audit `LEAVE_CANCELLED`. A reversal into a lapsed cycle restores and immediately
  re-lapses the days (A15). The HOD is told through the application list (no notification until M3b).
- **Roster change after leave:** the roster's leave guard (roster design, validation 7) refuses an HOD change between a working and an off shift
  on a day inside a PENDING / APPROVED leave; HR's correction calls `leaveApplicationService.onRosterChanged`, which flags the application for HR
  review (no automatic re-count of an approved leave; HR adjusts) — built in L3.
- **Adjustment / opening** (`leaveLedgerService.adjust`, `HR.LEAVE.ADJUST` campus-wide): +/- days with a note; never edits a row. Audit
  `LEAVE_BALANCE_ADJUSTED`.

### One-hour permission (slice L6, after L4) **[owner 2, D7]**

A request type on the same engine: `permission_applications` (employment, date, from-time / to-time <= 1 hour, reason, status), limits from
`hr.one_hour_per_year` 6 / `hr.one_hour_per_month` 1 (counted from approved + pending rows), workflow `HR_PERMISSION` with one SUBJECT step
"Incharge" resolved as: the employee's **immediate incharge** (Q5) -> else the department's incharge -> else the HOD, the applicant skipped as in
D3. No ledger (not a leave balance); attendance later reads approved permissions. Own short design note before its plan.

### Screens (HRM module, `src/constants/nav.js`)

- **Employee page:** "Create login" button (`HR.EMPLOYEE.LOGIN`; dialog: channel SMS / e-mail with the masked address, confirm) and, once linked,
  "Login: <username> (linked)" with **Resend initial password / link**. Never shows the password.
- **`/hr/leave` — My leave** (needs a linked user): balance cards, "Apply for leave" sheet with a live preview (days per date with the roster
  shift or "not rostered", holidays named, conversion, the approval steps it will go through — e.g. "HOD skipped (you are the head) -> HR",
  balance after), my applications (paginated, by year), withdraw / cancel before start.
- **`/hr/leave/applications`** (VIEW in scope): filters; badge "Waiting for HOD > 3 days" from `hr.hod_approval_days`; filter "Not rostered"
  (`ROSTER_MISSING`); "Apply on behalf"; detail with days, flags, approval progress, ledger effect.
- **`/hr/leave/balances`** and the **ledger** with Adjust / Opening dialogs (ADJUST).
- **`/hr/leave/calendar`** — month grid of who is on leave in a department (one month, one department), with the roster's offs shown.
- Approving in the existing **`/approvals`** inbox. **Leave-type form:** the two new flags. **Policy settings:** three switches + accrual start.

### Services (one owner each)

`employeeLoginService` (create / resend login; calls the user and password services' internals — the user feature stays the only writer of
`users`, so this is a method on `userService` with its own permission path, e.g. `userService.createForEmployee`) · `leaveLedgerService` ·
`leaveAccrualService` · `leaveApplicationService` · `leaveApprovalSubject` · read methods for lists / balances / calendar (`scopeSql`).
Reads the roster only through `rosterReadService`. Everything leave-specific in `src/features/leave/`.

## Assumptions (my reading; each to be confirmed or corrected)

- **A1** The policy's "employees" = the five employment categories; eligibility is only by entitlement rows.
- **A2** LWP's 12-day limit is the seeded MONTHLY + lapsing entitlement (seed today `lapses_at_year_end = 0` for LWP — HR should set it to 1).
- **A3** Category on the credit date decides the rule; the service year stays the employment's.
- **A4** ON_COMPLETION service counts only terms whose category has a row for the type.
- **A5** Monthly credits are rounded to half days on the cumulative total.
- **A6** PER_OCCASION has no limit on occasions and no service condition.
- **A7** Unknown or OTHER gender is refused for a gender-restricted type.
- **A8** Holidays in the range are never leave days.
- **A9** Half day only on a one-day application; one half-day leave per date.
- **A10** The day limits count a continuous absence across adjacent applications, joined over holidays / weekly offs / offs.
- **A11** *(replaced by A17)*.
- **A12** Carry-forward on post-retirement is posted when the new employment is created.
- **A13** "Within one day of resumption" = `to_date` + 2 calendar days.
- **A14** An HOD sees department applications only through a role assignment with `HR.LEAVE.VIEW` scoped to the department; being
  `head_user_id` alone lets them decide (and read the request through the inbox), not browse.
- **A15** Cancelling leave from a lapsed cycle gives no days back.
- **A16** Pending applications reserve balance; nothing is debited until HR's final approval.
- **A17 [to confirm, owner 2 D2]** The Director step applies **only** for `OVER_DIRECTOR_DAYS` (switch on, run above the setting) or a type with
  `requires_director` (ESI, SLP, SLW). The 30-day-window, late and after-lock flags go to HR's final decision, not to the Director (Q2).
- **A18** "Parent department's head" = one level up only; above that, HR.
- **A19** OPENING rows are the legacy balance as of 2026-12-31, and cycles already running continue from their position on 2027-01-01.
- **A20** ESI, SLP and SLW get entitlement rows (credit mode `NONE` / `PER_OCCASION`, days per HR) so they pass check 2 without a code exception;
  until then they cannot be applied for.
- **A21** The e-mail channel sends the existing one-time **set-password link**, not a password (no password in a mailbox).
- **A22** A weekly off / off day comes only from a **published** roster; a draft roster counts as "no roster".

## Left to the builder

Column widths, sheet/dialog layout, exact messages, the calendar grid from shadcn parts, info-dialog wording, fixtures; the constants file
naming the four type codes the special rules need (CL, AL, LWP, SL), resolved to ids per campus; which engine component is reused on the
detail page. A rule that needs a new column goes back to the owner.

## Slicing (one plan each, in order) **[re-sliced 2026-11-22, owner 2]**

0. **R1 — Roster core and read API** (`design-hrm-shift-roster.md`) — prerequisite of L3. **R2** (bulk tools, transfers) follows; **R3**
   (correction, history, overview, my roster) after L1; **R4** (legacy roster import) before leave go-live.
1. **L1 — Login, links, switches and balances.**
   **(a) Login and link first:** migration `users.person_id` + `HR.EMPLOYEE.LOGIN` + the base role (Q4); "Create login for employee" with SMS
   (new template, Q3) / e-mail (set-password link), resend, user-form link picker; audits. *Exit (a): HR creates a login; the employee signs in,
   changes the password and sees their own name.*
   **(b) Balances:** migration `employments.is_doctor`, `leave_types.exempt_from_day_limits` + `requires_director` (seeded), the three switches,
   `hr.leave_accrual_start_date` = 2027-01-01, `leave_balance_entries`, `HR.LEAVE.*` rights. Doctor switch, leave-type flags, policy page,
   ledger + accrual services, worker step, balances / ledger screens, opening / adjust dialogs. *Exit (b): HR sees correct balances.*
2. **L2 — Engine extension (Approach B). Superseded by approval engine v2 AW1 + AW2** (see the note in "Approval engine"); leave L3 can start
   now that AW2 is built. SUBJECT approvers with skip, conditions, snapshot, excluded deciders; `DIRECTOR` role; workflow editor
   support; document approval regression. Can be built in parallel with L1.
3. **L3 — Applications and approval** (needs R1, L1, L2). `leave_applications`, `leave_application_days`, `HR_LEAVE` workflow seed (HOD ->
   Director? -> HR), `LEAVE` sequence. Apply / preview / submit with every check incl. roster days and the fallback, subject callbacks, debit on
   HR approval, withdraw / cancel / reversal, roster leave guard hook, My leave. *Exit: apply -> HOD -> HR approves -> balance drops; >4 days or
   ESI adds the Director; HOD's own leave skips step 1; >5 refused; the switches change their rules; unrostered dates flagged.*
4. **L4 — HR and HOD views.** Applications list with the overdue and "not rostered" filters, apply-on-behalf, detail page, department calendar.
5. **L5 — Legacy balances import** (own design / runbook, `medi_hrm` -> OPENING rows as of 2026-12-31) — **must be loaded and reconciled before
   2027-01-01**, the accrual start.
6. **L6 — One-hour permission** (own short design note; needs the incharge answer, Q5).

## Tests and gates

Written with each plan, **run only when the owner approves**. Unit: accrual table tests (incl. the 2027-01-01 start and a cycle already
running), day counting (institution holidays, roster weekly off / other off / work / missing, half day), every apply rule with all three switches
ON and OFF, exempt types, `requires_director`, conversion, LWP exhaustion, SL certificate, policy schema cross-check; resolver: head, no head ->
parent, applicant is head -> skip, disabled head; login: password never in the result, the audit row or the logger (spy), refused when already
linked / no address / not campus-wide. Integration (`chams_test`): `postDue` twice = same rows; overlap key; concurrent submits / approvals;
debit only on HR's approval; skipped step snapshot; reversal rows; scope SQL; `users.person_id` unique; the document approval suite unchanged.
Component: apply sheet preview (roster days, step list), create-login dialog, policy switches. E2e (mock SMS / mail): create login -> first sign-in
forces the change; apply -> HOD -> HR -> balance; director path; HOD's own leave; cancel before start; withdraw. Migrations shown before applying;
`npm run lint` and `npm run build`; phase checklist and `Version.MD`.

## Owner questions still open (need an answer before plan L1 / L2)

Closed by the 2026-11-22 decisions: old Q1 (chain, Director role, HOD-is-applicant, no head), Q2 (exempt flag, window switch), Q3 (who applies),
Q4 (weekly offs from the roster), Q6 (start date, opening balances), Q7 (ESI flag), Q8 (cancellation), Q9 (doctor switch). Left:

1. **Who is "HR" at the final step:** CHAMS has no HR role. Create a new system role **`HR_OFFICER`** ("HR") whose holders decide (any one of
   them, campus-wide), or name specific users? Should the same role also hold `HR.LEAVE.CANCEL` / `ADJUST` / `HR.EMPLOYEE.LOGIN`?
2. **Director triggers (A17):** confirm the Director step is added **only** for more than `hr.leave_director_above_days` consecutive days and for
   ESI / special leaves — and that the 30-day-window, late and after-lock cases go to HR's final decision without the Director (the policy calls
   them "management approval").
3. **Delivering the initial password:** (a) SMS needs a **second DLT-registered template** on the SAP gateway (e.g. "Your Medicity login: user
   {username}, password {password}. Change it at first sign-in."); can the business register it, and what is its approved text? (b) For e-mail,
   OK to send the existing **one-time set-password link** instead of a password (A21)?
4. **Employee logins:** username = the **Emp No** (proposal) or something else? And create a base system role **`EMPLOYEE`** ("Staff") that every
   created login gets, holding `HR.LEAVE.ACCESS / VIEW / APPLY` with **own records** (SELF) scope and `HR.ROSTER.VIEW` SELF — and should HODs get
   `HR.LEAVE.VIEW` for their department through a role (A14)?
5. **"Immediate incharge" for one-hour permission (L6):** CHAMS has no incharge or reporting-manager field. Should each employee get an
   effective-dated **reporting incharge** (a schema change, also useful for rosters), or is "incharge" a department-level role (users with a
   department-scoped role), with the HOD as the fallback?
6. **Parent head (A18):** when the department has no head, only the **direct** parent's head — or walk up the hierarchy to the nearest department
   that has a head before falling back to HR?
