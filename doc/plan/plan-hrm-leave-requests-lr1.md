# Leave requests (LR1): apply, approve, debit, cancel — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An employee applies for leave on a **My leave** page (with a live preview of days, conversion, approval steps and balance after), the head of department and HR (and the Director when a rule needs one) approve it in the existing approvals inbox, the ledger is debited when HR approves, and the leave can be withdrawn or cancelled with reversal rows.

**Architecture:** Two module-started approval kinds (`LEAVE`, `LEAVE_DIRECTOR`) on the engine extensions already built (`approvalService.start`, subject loaders, skippable stage). A pure rules module counts days and runs the policy checks; one service owns applications; the ledger keeps one writer (two new methods in `leaveLedgerService`). One more small generic engine hook (`closeHandlers`) lets a kind react when its request is rejected, returned or withdrawn.

**Tech Stack:** Next.js 16 (JavaScript), MySQL 8 via `mysql2/promise`, zod, React 19 + shadcn/ui, vitest.

**Spec:** [`design-hrm-leave-requests-and-approval.md`](./design-hrm-leave-requests-and-approval.md) (owner answers A1-A9 and Q5-Q6 folded in), with the engine part already built in [`plan-hrm-leave-approval-engine-extensions.md`](./plan-hrm-leave-approval-engine-extensions.md). Credits and balances: `design-hrm-leave-credits-and-balances.md`.

## Global Constraints

- CLAUDE.md rules 1-17. Server Action -> service -> repository; one `withTransaction()` per write with `auditService.record()` inside it; ledger and approval history append-only; days are `DECIMAL(5,1)` carried as integer tenths / decimal text, never floats; dates `DATE`, timestamps UTC `DATETIME(3)`, campus day Asia/Kolkata; application numbers from `document_sequences` (`sequenceService.nextNumber(conn, { campusId, documentType: "LEAVE", year })`, shown `LV-<year>-<6 digits>`).
- Employees by **Emp No** only; never the Emp ID. The person's gender / ESI flag are read only server-side inside the rules' input builder, never returned, logged or audited (same rule as the credits design).
- shadcn only (`Field`, `FieldLabel`, `FieldError`, `Sheet`, `Dialog`, `Table`, `Select`, `Badge`, `Alert`), light/dark, mobile width; navigation only in `src/constants/nav.js`; every list paginated (25 a page) and date-bounded (by year).
- **Schema, authorization and engine changes are shown to the owner before use:** migration `0080` is created but **not applied**; the new rights / role and the `closeHandlers` hook are called out in the final report. No new npm package.
- **Tests are written, never run** (CLAUDE.md). Every test step says "write"; commands are reported at the end. No browser / Playwright.
- Final gates: `npm run lint`, `NODE_ENV=production npm run build`, `Version.MD` entry under `## [Unreleased]`, phase checklist line, design-doc status note.

## Decisions taken in this plan (owner may overrule; each is also in the final report)

- **D1 Self-service rights:** an employee needs **no data right** to apply for their own leave (the person comes from the login, `actor.personId`, exactly like My attendance); a menu right **`HR.MYLEAVE.ACCESS`** shows the page. **`HR.LEAVE.APPLY`** (scoped) is for applying **on behalf** of someone (service supports it; its screen is LR4). **`HR.LEAVE.CANCEL`** (campus-wide) lets HR cancel an approved leave after it started; **given to SUPER_ADMIN, ADMIN and HR_MANAGER**. This replaces the design doc's "APPLY = SELF" idea.
- **D2 `EMPLOYEE` role** is created (rights `HR.MYLEAVE.ACCESS`, `HR.MYATTEND.ACCESS`). **Giving it to employee logins is HR's job** in the role / user screens (there is no automatic assignment yet).
- **D3 No drafts in LR1** (apply sends at once); statuses `PENDING`, `APPROVED`, `REJECTED`, `RETURNED`, `WITHDRAWN`, `CANCELLED`.
- **D4 Certificates** (second sick leave within 30 days; ESIC approval copy): the apply screen shows a warning "Give the certificate to HR" and the application carries the flag `CERTIFICATE_REQUIRED`; **uploading the file to the application is a later slice** (file engine).
- **D5 Workflows are created by HR** in Settings -> Approval workflows (stage 1 "Head of department" with the **Mandatory step** box unticked, then "HR" role `HR_MANAGER`; the Director kind adds a named-person stage). No workflow created = refused with "No workflow created for Leave application".
- **D6 A past-dated application** (provisional / emergency leave) needs a **sanction note** (who gave the phone sanction, when; 3-200 characters), carries flag `PROVISIONAL`; a request submitted after the policy deadline gets flag `LATE` and goes to the **Director kind** (assumption A5). A month whose attendance lock has passed **refuses** the application.
- **D7 No-balance types:** a leave type is applicable when the employee's current category has an entitlement row for it. Its balance is checked when the credit mode is `MONTHLY`, `ON_COMPLETION` or `YEARLY`, or `NONE` with at least one ledger row for that employee and type (post-retirement annual leave); a `NONE` type with no ledger rows (ESI, special leave) is applicable without a balance; `PER_OCCASION` (maternity) is limited to `days_per_year` days per application.
- **D8 Approval steps in the preview** list the stage names of the workflow that would be used; the skip of the head stage for a head's own leave is stated in a sentence, not computed.
- **D9 Status of a request whose debit fails** stays `PENDING` until the failed action is run again on the existing "Approval failures" screen.

## Review Focus

- **Overlap and double submit:** two applications for the same day (also from two tabs): the second is refused, no half-written rows. Pinned in Tasks 5 and 6.
- **Half day:** only on a one-day application of a type that allows it; `FIRST_HALF` / `SECOND_HALF` counts 0.5; a half day on a holiday or weekly off is refused (zero leave days). Pinned in Task 4.
- **A range with only holidays / weekly offs** (zero leave days): refused, not saved. Pinned in Task 4.
- **Balance race:** two approvals finishing at once, or HR adjusting the balance between submit and approval: the debit is re-checked under the employment lock; if it no longer covers it the action fails and the application stays PENDING. Pinned in Task 6.
- **Withdraw / cancel / reject frees the days** (the same days can be applied for again) and **writes reversal rows** for an approved leave (never an update or delete). Pinned in Task 6.
- **Head applying for own leave** and **no head**: the head stage is skipped, the request still reaches HR; the applicant can never approve their own leave. Pinned in Task 6 (integration).
- **Cancel rules:** the employee cancels before the first leave day only; after it started only `HR.LEAVE.CANCEL`; a cancelled leave from a lapsed cycle restores nothing (assumption A15). Pinned in Task 6.
- **A tampered apply** (another employee's `employmentId`, a leave type of another campus, dates a year long, a past date without a sanction note): refused on the server. Pinned in Task 5.

---

### Task 1: Migration `0080` and the rights, role and settings it brings

**Files:**
- Create: `database/migrations/0080_create_leave_applications.sql`
- Modify: `src/constants/permission-catalogue.js` (new rights + menu group), `src/constants/test/permission-catalogue.test.js`, `database/seed.js` / `database/seeds/leave-masters.js` (the three type flags and the ESI / SLP / SLW entitlement rows)
- Test: `src/features/leave-application/integration/leave-application-schema.test.js`

**Interfaces (produces):**
- `leave_applications(id, campus_id, application_no BIGINT, employment_id, employee_id, organization_id, department_id NULL, leave_type_id, from_date DATE, to_date DATE, session ENUM('FULL','FIRST_HALF','SECOND_HALF'), leave_days DECIMAL(5,1), reason VARCHAR(500), sanction_note VARCHAR(200) NULL, status ENUM('PENDING','APPROVED','REJECTED','RETURNED','WITHDRAWN','CANCELLED'), needs_director TINYINT(1), rule_flags VARCHAR(200) NOT NULL DEFAULT '' (comma-separated codes from `LATE, PROVISIONAL, OVER_DIRECTOR_DAYS, DIRECTOR_TYPE, OVER_WINDOW, ROSTER_MISSING, CERTIFICATE_REQUIRED`), approval_request_id NULL, applied_by, submitted_at, decided_at NULL, cancelled_at NULL, cancelled_by NULL, cancel_reason VARCHAR(200) NULL, created_at, updated_at)`, `UNIQUE (campus_id, application_no)`, FKs to employments / employees / leave_types / users, index `(employment_id, from_date)` and `(campus_id, status, from_date)`.
- `leave_application_days(id, application_id, employment_id, leave_date DATE, day_kind ENUM('LEAVE','HALF_LEAVE','HOLIDAY','WEEKLY_OFF','OFF'), leave_type_id NULL (the type after conversion), days DECIMAL(2,1), holiday_id NULL, roster_shift_id NULL, unrostered TINYINT(1), counts_for_weekly_off TINYINT(1), is_active TINYINT(1) DEFAULT 1, active_employment_id BIGINT GENERATED ALWAYS AS (IF(is_active = 1, employment_id, NULL)) STORED, UNIQUE (active_employment_id, leave_date))` — a database-level refusal of two live leaves on one day (a half day is one row for its date).
- `leave_types` gains `exempt_from_day_limits TINYINT(1) NOT NULL DEFAULT 0` and `requires_director TINYINT(1) NOT NULL DEFAULT 0`; set to 1 for codes `ML, CNFL, ESI, SLP, SLW` (exempt) and `ESI, SLP, SLW` (director).
- Rights (`INSERT IGNORE INTO permissions`): `HR.MYLEAVE.ACCESS`, `HR.LEAVE.APPLY`, `HR.LEAVE.CANCEL`. Grants: `HR.LEAVE.APPLY` and `HR.LEAVE.CANCEL` to SUPER_ADMIN, ADMIN, HR_MANAGER; `HR.LEAVE.ACCESS`, `HR.LEAVE.VIEW` to HR_MANAGER; `HR.MYLEAVE.ACCESS` to SUPER_ADMIN, ADMIN, HR_MANAGER. New role `EMPLOYEE` ("Employee", not system) holding `HR.MYLEAVE.ACCESS` and `HR.MYATTEND.ACCESS` (insert only when absent).
- `app_settings` (`INSERT IGNORE`): `hr.leave_max_consecutive_rule_enabled` `'1'`, `hr.leave_director_rule_enabled` `'1'`, `hr.leave_window_rule_enabled` `'1'`.
- Seed rows: entitlement rows (`NONE`, 0 days, note `Allowed - no quota`) for ESI, SLP, SLW for each employment category stage so they pass "category has an entitlement row" (INSERT IGNORE; HR can change them on Leave by category).

- [ ] **Step 1: Write the migration** in the style of `0073` (header: what / why / tables). Do **not** apply it.
- [ ] **Step 2: Write the permission catalogue changes and their test** (menu group "My leave" -> `HR.MYLEAVE`, new `HR.LEAVE.APPLY` / `CANCEL` descriptions: "Apply for leave on behalf of an employee in scope", "Cancel an approved leave after it has started") following the existing `HR.LEAVE.*` entries.
- [ ] **Step 3: Write the schema integration test (not run):** both tables exist; inserting two live day rows for one employment and date fails with a duplicate key, but succeeds when the first has `is_active = 0`; the three type flags are set for the codes above; the three settings exist and default to `1`; the rights exist and ADMIN holds `HR.LEAVE.CANCEL`; role `EMPLOYEE` holds exactly the two menu rights.
- [ ] **Step 4: Verify** `npm run lint`. Report: apply with `npm run db:migrate`, test with the integration command from `package.json` for the file.

---

### Task 2: Policy switches and the two leave-type flags in the settings screens

**Files:**
- Modify: `src/features/hr-policy/services/hrPolicyService.js` (`KEYS`, `SWITCHES`), `src/features/hr-policy/validations/hr-policy-validation.js` (`POLICY_DEFAULTS`, schema, cross-check), `src/features/hr-policy/components/hr-policy-form.jsx`, `src/features/leave-type/{repositories/leaveTypeRepository.js,services/leaveTypeService.js,validations/leave-type-validation.js,components/leave-type-form.jsx,components/leave-type-info-dialog.jsx}`
- Test: the existing tests of those two features (`hr-policy-validation.test.js`, `hr-policy-service.test.js`, `hr-policy-form.test.jsx`, `leave-type-validation.test.js`, `leave-type-service.test.js`, `leave-type-form.test.jsx`)

**Interfaces:** `hrPolicyService.getPolicy()` additionally returns booleans `leaveMaxConsecutiveRuleEnabled`, `leaveDirectorRuleEnabled`, `leaveWindowRuleEnabled` (keys above, default `true`; correct the comment "switches default to off" to say each switch has its own default). The policy schema accepts the three booleans and adds one cross-check **only when the director and max switches are both on**: `leaveDirectorAboveDays < leaveMaxConsecutiveDays` (message "The days that need the Director must be fewer than the most consecutive days."). Leave-type rows and inputs carry `exemptFromDayLimits` and `requiresDirector` (booleans), editable with `HR.LEAVETYPE.EDIT`, audited with the existing leave-type events.

- [ ] **Step 1: Write failing tests (not run):** defaults are `true`; a stored `"0"` reads `false`; the cross-check refuses 5 / 5 with both switches on and accepts it with one off; the form shows each switch beside its number and disables the number (value kept) while the switch is off; the leave-type form round-trips the two flags and the info dialog lists them.
- [ ] **Step 2: Implement** the settings changes and the leave-type changes (read the two columns in the repository, write them in the service's update path, audit old / new values).
- [ ] **Step 3: Verify** `npm run lint`. Report the vitest commands for the six files.

---

### Task 3: Engine — the leave kinds, the subject loader and the close hook

**Files:**
- Modify: `src/features/approval/constants/document-kinds.js` (two kinds), `src/features/approval/services/subjectLoaders.js` (`leave_application`), `src/features/approval/services/approvalService.js` (`decide` and `cancel` call the close handler), `src/features/approval/services/executionHandlers.js` (two entries)
- Create: `src/features/approval/services/closeHandlers.js`, `src/features/leave-application/repositories/leaveApplicationRepository.js` (only `getApplicationSubject` in this task)
- Test: `src/features/approval/test/document-kinds.test.js`, `approval-service.test.js`, `execution-handlers.test.js`

**Interfaces:**
- Document kinds `LEAVE` ("Leave application") and `LEAVE_DIRECTOR` ("Leave application with Director approval"): `subjectType: "leave_application"`, `moduleSubmits: true`, no `submitPermission`, a one-sentence `description` each. (The existing test that asserts every kind has an employee subject and a submit right is updated to exempt `moduleSubmits` kinds; the three employee kinds stay unchanged.)
- `leaveApplicationRepository.getApplicationSubject(applicationId: number, conn?): Promise<{ id, campus_id, employee_id, department_id, organization_id, employment_category_id, user_id, summary_text } | null>` (the category is the employee term's; `user_id` is the login linked to the employment's person; `summary_text` = `Emp No <no> - <name> - <type code> <from> to <to>`).
- `subjectLoaders.leave_application(subjectId, conn)` -> the engine `Subject` shape (`employeeId` = the term id `employee_id`, `departmentId` = the snapshot, `summary` = `summary_text` cut to 200).
- `closeHandlers: Record<string /*document type*/, (conn, actor, request, outcome: "REJECTED" | "RETURNED" | "CANCELLED") => Promise<void>>` in `closeHandlers.js`; `approvalService.decide` calls `closeHandlers[request.document_type]?.(conn, actor, request, status)` inside its transaction right before `after` when the request ends REJECTED / RETURNED, and `approvalService.cancel` calls it with `"CANCELLED"` before returning; a kind with no entry is untouched (the three employee kinds have none).
- `executionHandlers.LEAVE` and `.LEAVE_DIRECTOR`: `(actor, request, conn) => leaveApplicationService.applyApproved(conn, actor, request)` (Task 6); `closeHandlers.LEAVE` / `.LEAVE_DIRECTOR`: `leaveApplicationService.onRequestClosed(conn, actor, request, outcome)` (Task 6).

- [ ] **Step 1: Write failing tests (not run):** the registry has the two kinds with `moduleSubmits`; `subjectLoaders.leave_application` maps a repository row (mock) to the subject shape; `approvalService.decide` on a REJECTED outcome calls the close handler once with `("REJECTED")` and writes nothing extra for the three employee kinds; `cancel` calls it with `"CANCELLED"`; both calls happen in the same `conn`; a close handler that throws rolls the decision back.
- [ ] **Step 2: Implement** the registry entries, loader, close hook (a handler map; the engine stays free of leave code) and the two handler entries (importing `leaveApplicationService` lazily is not needed: it is a normal import like the employee services).
- [ ] **Step 3: Verify** `npm run lint`. Report the three vitest files.

---

### Task 4: The rules — days, conversion and the policy checks (pure)

**Files:**
- Create: `src/features/leave-application/rules/leave-days.js`, `src/features/leave-application/rules/leave-checks.js`, `src/features/leave-application/constants/leave-application-constants.js` (flags, statuses, codes `CL AL LWP SL`, the document kind codes)
- Test: `src/features/leave-application/test/leave-days.test.js`, `leave-checks.test.js`

**Interfaces (all pure, no database, no clock; dates `YYYY-MM-DD` text; days in integer tenths):**
- `classifyDays({ from, to, session, holidays: Set<string>, roster: Map<string, "WORK" | "WEEKLY_OFF" | "OTHER_OFF">, liveDates?: Set<string> }): Array<{ date, kind: "LEAVE" | "HALF_LEAVE" | "HOLIDAY" | "WEEKLY_OFF" | "OFF", days: number /*tenths: 10, 5 or 0*/, unrostered: boolean }>` — a holiday date is `HOLIDAY`; else the roster kind (`WEEKLY_OFF` / `OTHER_OFF` -> `OFF`, `WORK` -> leave); **no roster entry -> leave with `unrostered: true`**; `session` other than `FULL` only when `from === to`, then `HALF_LEAVE` (5 tenths) on a working day; a one-day half day on a non-working day is zero leave.
- `planLeave(input): { errors: Array<{ code, message }>, days, leaveDays: number, perType: Map<number, number> /*tenths per leave type after conversion*/, conversion: { fromTypeId, toTypeId, tenths } | null, flags: string[], needsDirector: boolean, run: number, windowMax: number }` with `input = { today, nowIso, from, to, session, type: { id, code, halfDayAllowed, genderRestriction, doctorsOnly, exemptFromDayLimits, requiresDirector, isActive }, rule: { creditMode, daysPerYear, minServiceMonths } | null, person: { gender, isDoctor, serviceMonths }, holidays, roster, existing: { liveDates: Set<string>, adjoining: Array<{ from, to, tenths, exempt: boolean }>, windowRows: Array<{ date, tenths }>, pendingByType: Map<number, number>, balanceByType: Map<number, number>, hasLedgerByType: Set<number>, lastSickDate: string | null }, codes: { casual, annual, lwp, sick: number | null (leave type ids) }, settings: { maxConsecutive, maxConsecutiveEnabled, directorAbove, directorEnabled, windowDays, windowMax, windowEnabled, lockDay, lockTime } }`.
  Checks and outputs, in the design's order (error codes in capitals):
  1. `TYPE_INACTIVE`, `NOT_ALLOWED` (no `rule`), `MIN_SERVICE` (`serviceMonths < minServiceMonths`), `GENDER` (restricted type, person gender missing / other / not matching: "Gender is not recorded on the profile — ask HR"), `DOCTORS_ONLY`.
  2. `BAD_DATES` (`to < from`, more than 366 days), `HALF_DAY` (half day on a multi-day range or a type that does not allow it), `OVERLAP` (any live date in `existing.liveDates`), `NO_LEAVE_DAYS` (zero leave days).
  3. `MAX_CONSECUTIVE`: run = leave days + `adjoining` applications joined only by holiday / weekly off / off days (non-exempt types only) > `maxConsecutive` while `maxConsecutiveEnabled` -> error; **exempt types are neither counted nor limited**.
  4. Flags: `OVER_DIRECTOR_DAYS` (run > `directorAbove`, `directorEnabled`), `DIRECTOR_TYPE` (`type.requiresDirector`, always), `OVER_WINDOW` (leave days in any `windowDays` window that contains a day of this request, with `existing.windowRows`, > `windowMax`, `windowEnabled`, non-exempt), `ROSTER_MISSING` (any unrostered leave day), `PROVISIONAL` (`from < today`), `LATE` (past-dated and submitted after the earlier of `to` + 2 days and the 1st of the next month, campus date `today`), `CERTIFICATE_REQUIRED` (sick type with `lastSickDate` within 30 days of `from`).
  5. `AFTER_LOCK` error: any leave date in a month whose lock has passed (month M is locked once `nowIso` >= the `lockDay` of month M+1 at `lockTime`, campus time).
  6. Balance: types whose balance is checked (design D7: `MONTHLY` / `ON_COMPLETION` / `YEARLY`, or `NONE` with `hasLedgerByType`): `tenths <= balance - pending` else error `BALANCE` naming the type; `PER_OCCASION`: `tenths <= daysPerYear * 10` else `OCCASION_MAX`.
  7. `LWP_FIRST`: LWP refused while casual or annual `available` (> 0).
  8. **Conversion (policy p. 31-32):** a casual-leave application converts to annual leave when annual `available` > 0 **and** (leave days > 1 **or** the range contains a holiday / weekly off / off day **or** the day before `from` / after `to` is a holiday / weekly off / off day or in `liveDates`); only the CL **leave** days convert (never the holiday / off days), up to annual `available` (the rest stay casual); `perType` reflects the split and `conversion` is set; with no annual balance nothing converts.
  9. `needsDirector` = `OVER_DIRECTOR_DAYS` or `DIRECTOR_TYPE` or `LATE` (assumption A5). `OVER_WINDOW`, `ROSTER_MISSING`, `PROVISIONAL`, `CERTIFICATE_REQUIRED` do not add the Director.

- [ ] **Step 1: Write the tests (not run)**, each with exact numbers: `classifyDays` (a holiday inside a range, a Sunday weekly off from the roster, `OTHER_OFF`, a day with no roster entry -> unrostered leave, half day on one working day = 5 tenths, half day on a weekly off = zero, half day over two days refused); every check above with its boundary (run 4 ok / 5 ok with Director flag / 6 refused at defaults 4 and 5; 4 days in a 30-day window ok, 5 flagged; switch off -> rule ignored; exempt type not counted; before / after the lock instant; `LATE` on the day `to + 2` vs `+ 3` and across a month end; balance 3.0 with 2.0 pending and a 1.5-day request refused; maternity 181 days refused; LWP refused while CL balance > 0); conversion table (one CL day with AL balance and no neighbour stays CL; two CL days with AL 5.0 -> 2 AL; CL on a Friday before a weekly off with AL balance -> converts the CL day only; AL balance 1.0 and 3 CL days -> 1 AL + 2 CL; no AL balance -> no conversion); `needsDirector` truth table.
- [ ] **Step 2: Implement** both modules (constants file names the codes and flags once; no leave type is matched by name).
- [ ] **Step 3: Verify** `npm run lint`. Report `npx vitest run src/features/leave-application/test/leave-days.test.js src/features/leave-application/test/leave-checks.test.js`.

---

### Task 5: Repository and the apply flow (preview and submit)

**Files:**
- Modify: `src/features/leave-application/repositories/leaveApplicationRepository.js` (full set), `src/features/leave-balance/repositories/leaveCreditRepository.js` (read helpers if missing: gender / doctor already exist: `getPersonFlags`, `getPersonIsDoctor`)
- Create: `src/features/leave-application/services/leaveApplicationService.js`, `src/features/leave-application/validations/leave-application-validation.js`, `src/features/leave-application/lib/build-leave-context.js`
- Test: `src/features/leave-application/test/leave-application-service.test.js` (unit), `src/features/leave-application/integration/leave-application-service.test.js` (MySQL)

**Interfaces:**
- Validation `applyLeaveSchema = { employmentId?: positive int (own employment when omitted), leaveTypeId: positive int, from: ISO date, to: ISO date, session: "FULL" | "FIRST_HALF" | "SECOND_HALF" (default "FULL"), reason: 3-500 chars, sanctionNote?: 3-200 chars }`; the service requires `sanctionNote` when `from < today`.
- Repository (SQL only; the repository keeps every date as `YYYY-MM-DD` text): `insertApplication(row, conn)`, `insertDays(applicationId, employmentId, days, conn)`, `setApprovalRequest(applicationId, requestId, conn)`, `getApplication(id, conn?)`, `getApplicationForUpdate(id, conn)`, `setStatus(id, status, { decidedAt?, cancelledAt?, cancelledBy?, cancelReason? }, conn)`, `deactivateDays(applicationId, conn)`, `listLiveDates(employmentId, from, to, conn)`, `listAdjoining(employmentId, from, to, conn)` (PENDING / APPROVED applications touching the range within 14 days), `listWindowRows(employmentId, from, to, conn)` (non-exempt leave day rows of PENDING / APPROVED applications), `sumPendingByType(employmentId, conn)`, `listApplications({ campusId, scope, user, filters: { status, year, employmentId, q }, limit, offset }, conn)`, `countApplications(...)`, `listHolidays(campusId, organizationId, from, to, conn)` (active holidays of the campus that apply to the organization: **no `holiday_organizations` rows = all institutions**).
- `buildLeaveContext(actor, input, conn): Promise<{ employment, terms, person, type, rule, planInput }>` — loads, for the (own or on-behalf) employment: the employment (campus check, live on every day), current-term category, gender / doctor (server only), service months, the leave type and the category rule, holidays, `rosterReadService.getPublishedDays(employmentId, from - 1, to + 1)` mapped to `WORK` / `WEEKLY_OFF` / `OTHER_OFF`, the ledger sums (`ledgerRepository.sumsByType`) and `hasLedgerByType`, `existing.*` from the repository, the settings from `hrPolicyService.getPolicy()`, the type ids for CL / AL / LWP / SL by code, and returns the input for `planLeave`.
- `leaveApplicationService.preview(actor, input): Promise<{ days, leaveDays: string, perType: Array<{ leaveTypeId, code, days: string }>, conversion, balanceAfter: Array<{ code, before: string, after: string }>, flags, needsDirector, kind: "LEAVE" | "LEAVE_DIRECTOR", steps: Array<{ stageNo, name }>, errors: string[], warnings: string[] }>` — read-only, no transaction, never writes; `warnings` carries the certificate sentence, the late / provisional notice and "No roster published for N days; the approvers will confirm"; `steps` from `workflowService.findFor(kind, subject)` + the version's stage names (empty with a warning when no workflow exists).
- `leaveApplicationService.submit(actor, input): Promise<{ applicationId, applicationNo: string }>` — authorization: the employment belongs to `actor.personId` (own) **or** `HR.LEAVE.APPLY` in scope covers the employee (`scopeAllows` with organization and department) — otherwise `FORBIDDEN`; then **one `withTransaction`**: lock the employment row (`creditRepository.lockEmployment`), rebuild the context under the lock, `planLeave`, throw `errors.validation(first error message, { ... })` on any error, number from `sequenceService`, insert the application (`PENDING`, snapshot department / organization of the first leave day) and its day rows, `approvalService.start(conn, actor, { documentType: plan.needsDirector ? "LEAVE_DIRECTOR" : "LEAVE", subjectId: applicationId, payload: { applicationNo, leaveType: code, from, to, leaveDays: "2.0", flags: "LATE,OVER_WINDOW" } })`, store `approval_request_id`, audit `LEAVE_APPLIED` (ids, dates, type, flags; **no reason text, no gender / ESI**).

- [ ] **Step 1: Write the unit tests (not run)** with repositories, `planLeave` inputs and `approvalService.start` mocked: submit by someone else's person is `FORBIDDEN`; own submit calls `start` once with the right kind and payload and stores the request id; an error from `planLeave` writes nothing and is surfaced as the first message; `needsDirector` picks `LEAVE_DIRECTOR`; a past date without `sanctionNote` is refused; `preview` never calls an insert and returns `kind` / `steps`; a tampered `employmentId` without `HR.LEAVE.APPLY` is `FORBIDDEN`; the audit event holds no reason text.
- [ ] **Step 2: Write the integration test (not run)** on `chams_test` (own workflow rows as the approval integration tests do: stage 1 `PERSON` skippable, stage 2 `PERSON`): submit writes the application, its day rows and an approval request (`subject_type = 'leave_application'`, stage opened); a second submit for an overlapping range is refused and leaves no extra rows; two applications for different dates are open at once; a holiday inside the range is a `HOLIDAY` day row and does not count; a published roster weekly off is `WEEKLY_OFF`; no workflow -> "No workflow created for Leave application" and nothing is written; a head applying for their own leave has the first stage `SKIPPED` and HR assigned; the pending reservation lowers the next application's available balance.
- [ ] **Step 3: Implement** the repository, `build-leave-context.js` and the service; day rows use `classifyDays` output and the **converted** leave type per day (the conversion assigns the earliest leave days to AL first); keep the service free of SQL.
- [ ] **Step 4: Verify** `npm run lint`. Report the unit and integration commands.

---

### Task 6: Approval result, withdraw, cancel and the ledger rows

**Files:**
- Modify: `src/features/leave-application/services/leaveApplicationService.js`, `src/features/leave-balance/services/leaveLedgerService.js`, `src/features/leave-balance/repositories/leaveLedgerRepository.js` (a `listDebitsForApplication`)
- Test: `src/features/leave-application/test/leave-application-service.test.js`, `src/features/leave-application/integration/leave-application-approval.test.js`, `src/features/leave-balance/integration/leave-ledger-service.test.js`

**Interfaces:**
- `leaveLedgerService.postDebits(conn, actor, { employmentId, applicationId, entries: Array<{ leaveTypeId, tenths /*positive*/, effectiveOn }> }): Promise<void>` — runs inside the caller's transaction (no campus-wide right check: the approved action is the authorization), locks the employment, **re-checks** that each type's balance (ledger sum) covers `tenths` for the types whose balance is checked (same rule as D7; else `errors.conflict("The balance no longer covers this leave.")`), inserts one `DEBIT` row per entry (negative days, `leave_application_id`, `credit_key` null, note `Leave <applicationNo>`), cycle start from the same helper the opening balances use, audit `LEAVE_BALANCE_ADJUSTED`.
- `leaveLedgerService.reverseDebits(conn, actor, { employmentId, applicationId, reason }): Promise<number /*rows reversed*/>` — one `REVERSAL` row (positive days, `reverses_entry_id`) per DEBIT row of the application not yet reversed; idempotent (a second call reverses nothing); a reversal into a lapsed cycle restores the days in that cycle and nothing else (assumption A15).
- `leaveApplicationService.applyApproved(conn, actor, request)` (called by the execution handler, its own retriable transaction): load the application `FOR UPDATE`; if already `APPROVED` return (idempotent); `postDebits` for the application's per-type leave days (sum of its active `LEAVE` / `HALF_LEAVE` day rows by `leave_type_id`, `effectiveOn` = the first day of that type), status `APPROVED`, `decided_at`, audit `LEAVE_APPROVED`.
- `leaveApplicationService.onRequestClosed(conn, actor, request, outcome)`: `REJECTED` -> `REJECTED`, `RETURNED` -> `RETURNED`, `CANCELLED` -> `WITHDRAWN`; deactivate the day rows (`is_active = 0`); audit `LEAVE_REJECTED` / `LEAVE_RETURNED` / `LEAVE_WITHDRAWN`.
- `leaveApplicationService.withdraw(actor, applicationId)` — the applicant (own person) of a `PENDING` application; calls `approvalService.cancel(actor, requestId)` (whose close hook does the rest); a non-pending application is a conflict.
- `leaveApplicationService.cancel(actor, applicationId, { reason })` — an `APPROVED` application: the **employee** (own person) **before the first leave day** (today < `from_date`) with an optional reason; **after it started** (or for someone else) only `HR.LEAVE.CANCEL` campus-wide with a required reason (3-200); one transaction: lock, `reverseDebits`, deactivate the day rows, status `CANCELLED`, `cancelled_at / by / reason`, audit `LEAVE_CANCELLED`.

- [ ] **Step 1: Write the integration tests (not run)** with real workflows: approve both stages -> request APPROVED, run `executionService.run` -> one DEBIT row per leave type with the right negative days, application `APPROVED`, `balance` lower; running the execution twice debits once; a balance lowered between submit and approval makes the action fail (execution FAILED, application still `PENDING`, no DEBIT row); reject / return at stage 1 -> application `REJECTED` / `RETURNED`, day rows inactive, the same dates can be applied for again; withdraw a pending one -> `WITHDRAWN`, request `CANCELLED`, days free; employee cancel before the start -> REVERSAL rows, balance restored, `CANCELLED`; employee cancel after the start -> `FORBIDDEN`; HR cancel after the start with a reason -> allowed, without a reason refused; cancel twice -> the second is a conflict and writes no extra reversal; a CL->AL conversion posts the AL and the CL debits separately.
- [ ] **Step 2: Write unit tests (not run)** for `postDebits` re-check (mock repository: balance too low -> conflict, no insert) and `reverseDebits` idempotency.
- [ ] **Step 3: Implement** the methods above; no business rule moves into the handlers or the engine.
- [ ] **Step 4: Verify** `npm run lint`. Report the commands.

---

### Task 7: Reads for the pages

**Files:**
- Create: `src/features/leave-application/services/leaveApplicationReadService.js`
- Modify: `src/features/leave-application/repositories/leaveApplicationRepository.js` (list / count already listed in Task 5; add `listDaysForApplication`)
- Test: `src/features/leave-application/test/leave-application-read-service.test.js`

**Interfaces:**
- `leaveApplicationReadService.getMyLeave(actor, { year?, page? }): Promise<{ state: "NOT_LINKED" | "NO_EMPLOYMENT" | "OK", employmentId?, balances: <leaveBalanceReadService.getMyBalances(actor) result>, types: Array<{ leaveTypeId, code, name, halfDayAllowed: boolean }> /*the types the person may apply for: allowed by the category, active, shown by the same gender / doctor visibility rule as the balance cards*/, today: string, items: Array<ApplicationRow>, total, page, pageSize, years: number[] }>` — own applications only, by year (default current), 25 a page.
- `ApplicationRow = { id, applicationNo: string, leaveTypeCode, from, to, leaveDays: string, status, flags: string[], needsDirector, requestId, canWithdraw: boolean, canCancel: boolean /*approved and before the first day*/, submittedAt }`.
- `leaveApplicationReadService.listApplications(actor, { status?, year?, q?, page?, pageSize? })` — needs `HR.LEAVE.VIEW`; `scopeSql` on organization / department; rows with Emp No, name, department, type, dates, days, status, flags; bounded by year, 25 a page.
- `leaveApplicationReadService.getApplication(actor, id)` — the applicant or a `HR.LEAVE.VIEW` holder in scope; the application, its day rows (date, kind, type code, days) and `requestId`; anything else is not found.

- [ ] **Step 1: Write the unit tests (not run)** (repositories mocked): `NOT_LINKED` when `actor.personId` is null; `NO_EMPLOYMENT` with no employment; own list only; `canCancel` only for an approved application whose first day is after `today`; `canWithdraw` only for pending; a type hidden by the gender / doctor rule is not in `types`; the HR list refuses an actor without `HR.LEAVE.VIEW`, applies the scope in SQL (the repository is called with the scope), and shows Emp No only.
- [ ] **Step 2: Implement** the three reads.
- [ ] **Step 3: Verify** `npm run lint`. Report the vitest file.

---

### Task 8: The pages — My leave (apply) and Applications (HR / heads)

**Files:**
- Create: `src/features/leave-application/actions/leave-application-actions.js`, `pages/my-leave-page.js`, `pages/leave-applications-page.js`, `components/leave-apply-sheet.jsx`, `components/my-applications-table.jsx`, `components/cancel-leave-dialog.jsx`, `components/leave-applications-table.jsx`, `src/app/(portal)/(hr)/hr/leave/my/{page.js,loading.js}`, `src/app/(portal)/(hr)/hr/leave/applications/{page.js,loading.js}`
- Modify: `src/constants/nav.js` (Leave group: "My leave" -> `/hr/leave/my` access `HR.MYLEAVE.ACCESS` first, "Applications" -> `/hr/leave/applications` access `HR.LEAVE.ACCESS` after "Balances"), `src/constants/test/hr-leave-menu.test.js`
- Test: `src/features/leave-application/test/leave-apply-sheet.test.jsx`, `my-applications-table.test.jsx`, `leave-application-actions.test.js`

**Interfaces:**
- Actions (`runAction`): `previewLeaveAction(input)` -> `preview`, `submitLeaveAction(input)` -> `{ applicationId, applicationNo }` (revalidates `/hr/leave/my`, `/hr/leave/applications`, `/approvals`), `withdrawLeaveAction(applicationId)`, `cancelLeaveAction(applicationId, { reason })`.
- `/hr/leave/my` (server): `requireUser`, `requirePagePermission(actor, "HR.MYLEAVE.ACCESS")`, `leaveApplicationReadService.getMyLeave`; header "My leave"; state messages for `NOT_LINKED` ("Your login is not linked to an employee. Ask HR.") and `NO_EMPLOYMENT`; balance cards (reuse `MyLeaveBalanceCard` data), an **Apply for leave** button opening the sheet, my applications (year filter, `Withdraw` / `Cancel` actions, status `Badge`, flags as small badges, link to `/approvals/<requestId>`).
- Apply sheet (client, `Sheet`): `Field`s for leave type (`Select`), from / to (date inputs, `min` none), session (`Select`, only when one day and the type allows half days), reason (`Textarea`), sanction note (shown only when `from` is before today, required then, label "Who sanctioned it by phone, and when"); a **live preview** panel that calls `previewLeaveAction` after a 400 ms pause on every valid change and shows: the day list (date, "Leave" / "Holiday - Name" / "Weekly off" / "Off" / "Not rostered - counted"), leave days, the conversion sentence ("2 casual days count as annual leave"), balance before -> after, the approval steps ("Head of department -> HR" plus "Director" when `kind` is the Director one), `warnings` in an `Alert`, `errors` in a destructive `Alert`; **Send for approval** disabled while errors exist, while previewing or offline; on success a toast with the application number and the list refreshes.
- Applications page (HR / heads, `HR.LEAVE.ACCESS` + service `HR.LEAVE.VIEW`): filters status, year, search Emp No / name (URL params, server query), table, link to the request; forbidden -> `forbidden()`.

- [ ] **Step 1: Write the component tests (not run)** (actions mocked): the sheet asks for a sanction note only for a past date; Send is disabled while the preview has errors and enabled after a clean preview; the preview text shows conversion and steps from the mocked result; a half-day `Select` appears only for a one-day range of a half-day type; the table shows Withdraw only for pending and Cancel only when `canCancel`; the cancel dialog requires a reason after the start; `hr-leave-menu.test.js` lists "My leave" first and "Applications" after "Balances".
- [ ] **Step 2: Write the action tests (not run):** each action runs the service as the signed-in actor and revalidates the paths; a service error comes back through `runAction`.
- [ ] **Step 3: Implement** the actions, pages, components and nav items (shadcn parts only; no hard-coded colours; narrow screens scroll the tables sideways).
- [ ] **Step 4: Verify** `npm run lint`. Report the vitest commands.

---

### Task 9: End-to-end, documents and gates

**Files:**
- Create: `e2e/leave-requests.spec.js`
- Modify: `doc/plan/design-hrm-leave-requests-and-approval.md` (status: LR1 built; D1-D9 of this plan as an "LR1 decisions" note; the right names `HR.MYLEAVE.ACCESS`), `doc/plan/phase-1-platform-foundation.md`, `Version.MD`, `doc/plan/open-questions.md` (the decisions D1-D9 listed with a simple example each, **questions to the owner** where they are choices)

- [ ] **Step 1: Write the e2e spec (not run)** in the style of `e2e/leave-credits.spec.js`: seed (straight to the tables) a leave type with an entitlement and a ledger credit for an employee, a `PERSON` / `ROLE` workflow for the `LEAVE` kind, an employee login linked to the person with the `EMPLOYEE` role, and an approver; sign in as the employee, open **My leave**, apply for two days, see the preview, send; sign in as the approver and approve both stages; the employee's balance drops; the employee cancels before the start and the balance returns.
- [ ] **Step 2: Docs.** Update the three documents; in `Version.MD` describe in plain words: the new **My leave** page (apply with a live preview, conversion, steps, balance after; withdraw; cancel before the start), approval in the existing inbox (head of department, HR, Director when a rule needs one; the head stage is skipped for a head's own leave), debit on HR's approval, the policy switches and two leave-type flags, `EMPLOYEE` role and the new rights, migration `0080` **not applied**, tests written not run, and what is **not** in this release (certificate upload, apply on behalf screen, overdue badge / escalation, department calendar, attendance codes, HR creating workflows is required before anyone can apply).
- [ ] **Step 3: Gates.** Run `npm run lint` and `NODE_ENV=production npm run build`; both must pass. Final report: files changed, migration `0080` **not applied** (command), the new rights / role and the `closeHandlers` engine hook for the owner, decisions D1-D9, tests written and **not run** with the unit, integration and e2e commands.
