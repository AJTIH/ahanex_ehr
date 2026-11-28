# Missed-punch regularisation and one-hour permission requests (AR1) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An employee can ask, in the system, to regularise a missed punch and to leave one hour early; each request goes through the approval engine, and an approved one shows on My attendance, Team attendance and the Attendance report with HR's codes **MPP** and **OHP**; a waiting one never makes the day UA.

**Architecture:** Two small modules shaped like the leave module: a request table, a service that starts an approval request inside its own transaction (`approvalService.start`, kinds chosen by a pure rule), the engine's execution / close handlers for the result. The day engine (`rules/day-status.js`) gets two optional inputs (the day's regularisation, the day's permission) so every screen reads the same; a small read service gives them to the month reader (one call per page of people). One engine extension: an approver source "incharge, or the HoD when there is none".

**Tech Stack:** Next.js 16 (JavaScript), MySQL 8 via `mysql2/promise`, zod, React 19 + shadcn/ui, vitest. No new npm package.

**Spec:** [`design-hrm-attendance-requests.md`](./design-hrm-attendance-requests.md) (the rules table, the sheet effects, owner questions C1-C5). Policy: HR Policy - TMC Draft 2, "One hour permission", "Attendance punching", "Attendance locking".

## Global Constraints

- CLAUDE.md rules 1-17. Authorization on the server per record: the employee is found from the **login's person** (never from the request); approvers need no right. Employees by **Emp No** only. Audit every state change in the same transaction. Documents numbers from `document_sequences` (`REGULARIZATION`, `ONE_HOUR`), never `MAX()+1`. Append-only: a request's status moves, its history is the approval actions and audit.
- **Schema change (two tables, one setting) is shown to the owner before use:** migration `0083` is created, **not applied**. **No new right, no new role, no new npm package.** The approver-source extension (Task 4) touches the approval engine: pure resolver + builder, tests first, the existing resolver tests unchanged.
- The day engine stays **pure** (no I/O; the clock is `nowMs`); existing `day-status`, `month-view`, `day-explain`, `rule-examples` and component tests keep passing unchanged. A day with no request reads exactly as before.
- Every list is one bounded page; the sheets read the requests **once per page of people**.
- shadcn only, theme tokens only, light / dark, mobile width.
- **Tests are written, never run** (CLAUDE.md). No browser / Playwright. Final gates: `npm run lint`, `NODE_ENV=production npm run build`, `Version.MD` under `## [Unreleased]`, the phase checklist, the design doc status note.

## Decisions taken in this plan (owner may overrule; owner questions C1-C5 are in the design and `open-questions.md`)

- **D1 Kinds, not data, choose the approval chain:** `MISSED_PUNCH` (HOD, HR), `MISSED_PUNCH_L2` (HOD, HR, IT, SMO), `MISSED_PUNCH_L3` (+ Management), `MISSED_PUNCH_MONTH` (HOD, HR, Management), `ONE_HOUR`. All `moduleSubmits`; HR builds a workflow for each. Selection (pure, `chooseMissedPunchKind({ nth, monthNth, isHead, level1Max, level2Max, monthMax })`): a head: `_L2` up to `level2Max`, `_L3` beyond or when `monthNth > monthMax`; anyone else: `nth <= level1Max` -> `MISSED_PUNCH` (or `_MONTH` when `monthNth > monthMax`), `nth <= level2Max` -> `_L2` (or `_L3` when `monthNth > monthMax`), else `_L3`.
- **D2 The employee year** is the 12 months from the joining date of the employment (`employments.started_on`), anniversary to anniversary (answer to C1 changes only `employeeYear()`).
- **D3 Counts** are the employee's own requests that are APPROVED or PENDING in the period, plus the one being sent, taken under the employment lock (`creditRepository.lockEmployment`) so two sends queue.
- **D4 An approved missed punch = MPP, a full present day, no late / early / half-day deduction** (C2); a waiting one keeps A with a note and is never UA.
- **D5 One-hour effect:** with an in-punch that day, the day's end is the shift end minus 60 minutes; OHP when the person left inside the permitted hour, P when they stayed the whole shift; no in-punch -> ignored.
- **D6 After the deadline (`regulariseDeadline`) or the lock the missed-punch form refuses**, naming the last day; the one-hour form refuses past days and today after the permitted hour starts (C5).

## Review Focus

- **Deadline and lock boundaries of the missed-punch request:** the shift date + 2 days vs the 1st of the next month (the 31st, the 1st, a year end); the day after the deadline; a month already locked. Pinned in Task 2.
- **Counting and kind selection at every edge:** the 3rd, 4th, 6th and 7th request of the employee year; a joining anniversary falling in the month; two requests in one month; a head's own; a request withdrawn / rejected frees its place in the count. Pinned in Tasks 2 and 5.
- **One-hour limits:** the 7th in the year, a 2nd in the month (approved or waiting), a past day, today after the hour began, a day with no work shift, a holiday / weekly off, a day with approved leave. Pinned in Tasks 2 and 5.
- **The sheet rule "only after reporting for duty":** a permission with no in-punch does nothing; a punch-out earlier than the permitted hour still counts the difference as early going; a night shift (end after midnight). Pinned in Task 3.
- **Existing sheets and UA unchanged:** a day with no request reads exactly as before; a waiting regularisation suppresses UA exactly like a waiting leave. Pinned in Task 3.

---

### Task 1: Migration `0083` and the monthly setting

**Files:**
- Create: `database/migrations/0083_attendance_requests.sql`
- Modify: `src/features/hr-policy/services/hrPolicyService.js`, `src/features/hr-policy/validations/hr-policy-validation.js`, `src/features/hr-policy/components/hr-policy-form.jsx`
- Test: `src/features/attendance-request/integration/attendance-request-schema.test.js`, `src/features/hr-policy/test/hr-policy-service.test.js`, `hr-policy-validation.test.js`, `hr-policy-form.test.jsx` (extend)

**Interfaces:**
- Produces: tables `attendance_regularizations`, `one_hour_permissions` (columns as in the design); `app_settings` key `hr.regularize_month_max` = 1 (`INSERT IGNORE`); the policy object gains `regularizeMonthMax` (range 1-31, default 1) with a labelled field on the HR policy page ("A second regularisation in a month needs management after ...": the number is how many a month are free).

- [x] **Step 1: Write the tests.** Schema (`chams_test`, applied 0083): both tables and every column / key exist; the database refuses two live requests (PENDING / APPROVED) for one employment and day and allows a new one after the first is REJECTED / WITHDRAWN / CANCELLED; the setting row exists once with value 1. Policy: the new key is read with its default when missing, saved, audited, refused outside 1-31; the form shows and saves the field.
- [x] **Step 2: Write the migration** with the header block (what / why / tables / "Not applied until the owner has seen it"). A generated `live_key` column per table makes the live-day uniqueness (the pattern of `leave_application_days.active_employment_id`). No FK to polymorphic targets; FKs to campus, employment, employee, organization, department, user, approval request.
- [x] **Step 3: Implement** the policy key, default, range, form field.
- [x] **Step 4: Run later.**

### Task 2: The rules (pure)

**Files:**
- Create: `src/features/attendance-request/rules/employee-year.js`, `src/features/attendance-request/rules/regularization-checks.js`, `src/features/attendance-request/rules/one-hour-checks.js`, `src/features/attendance-request/constants/request-constants.js`
- Test: `src/features/attendance-request/test/employee-year.test.js`, `regularization-checks.test.js`, `one-hour-checks.test.js`

**Interfaces:**
- Produces: `employeeYear(joinedOn, date)` -> `{ from, to }` (the 12-month period from the last anniversary on or before `date`; 29 Feb joiners count 28 Feb in a common year); `planRegularization(input)` -> `{ errors: [{ code, message }], kind, nth, monthNth, deadline, flags }`, input `{ today, nowMs, date, dayRow ({ status, hasRosterWork }), missing, claimedIn, claimedOut, reason, joinedOn, isHead, live (the employee's requests in the year: [{ date, status }]), settings ({ withinDays, level1Max, level2Max, monthMax, lockDay, lockTime }) }`; `planOneHour(input)` -> `{ errors, nth, monthNth, permittedFrom, permittedTo }`, input `{ today, nowMs, date, shift ({ endTime, crossesMidnight } | null), dayKind, hasLeave, joinedOn, live, settings ({ perYear, perMonth, lockDay, lockTime }) }`; `chooseMissedPunchKind(...)` as in D1; constants: kinds, statuses, `MISSING` (IN / OUT / BOTH), labels.

- [x] **Step 1: Write the tests** (the Review Focus boundaries as cases): the deadline (`2027-03-05` + 2 = 7th; 31 March -> the 1st of April; 31 Dec -> 1 Jan), a request on the deadline day is allowed, the day after is refused with the last day named; the day must read ABSENT or MISSED_PUNCH, have a work shift, not be leave / off / present; the lock refusal for a locked month; `missing`, a time (HH:MM, and BOTH needs both), the reason 3-500; the Nth counting (approved + pending, not withdrawn / rejected), the anniversary boundary, the month count; `chooseMissedPunchKind` for every combination in D1 including a head; one-hour: the 7th of the year refused, the 2nd of a month refused, past days and today after the permitted hour started refused (a night shift ends after midnight), no shift / holiday / weekly off / approved leave refused, the permitted hour is `end - 60 minutes .. end`.
- [x] **Step 2: Implement** the three rule files and constants (pure; messages in plain words naming the numbers from the settings, not written in code).
- [x] **Step 3: Run later.**

### Task 3: The day engine, the codes and the read of requests

**Files:**
- Modify: `src/features/attendance/rules/day-status.js`, `day-explain.js`, `month-view.js`, `src/features/attendance/constants/attendance-rule-constants.js`, `src/features/attendance/services/attendanceMonthReader.js`
- Create: `src/features/attendance-request/services/attendanceRequestReadService.js`, `src/features/attendance-request/repositories/attendanceRequestRepository.js` (the read part)
- Test: `src/features/attendance/test/day-status.test.js`, `day-explain.test.js`, `month-view.test.js`, `attendance-month-reader.test.js` (extend), `src/features/attendance-request/test/attendance-request-read-service.test.js`, `src/features/attendance-request/integration/attendance-request-read.test.js`

**Interfaces:**
- Consumes: Task 1 tables. Produces: `deriveDay` takes `regularisation: { status: 'APPROVED' | 'PENDING', claimedIn, claimedOut } | null` and `permission: { status, permittedMinutes: 60 } | null`; results gain `regularised`, `waitingRegularisation`, `permissionUsed`; `statusCodeOf` -> `MPP` / `OHP`; `buildRows({ ..., requestDays })` rows gain `regularisation`, `waitingRegularisation`, `permission`; summary gains `regularised` and `oneHour` counts. `attendanceRequestReadService.listForMany(employmentIds, from, to)` -> `Map<employmentId, { regularisations: [...], permissions: [...] }>` (live PENDING / APPROVED rows only, no authorization, <= 62 days, one query per kind).

- [x] **Step 1: Write the tests.** Engine: approved regularisation on an ABSENT / MISSED_PUNCH day -> MPP, present, no deduction, never UA; waiting -> A (never UA), `waitingRegularisation` true, note sentence; a regularisation on a day that reads present is ignored; approved permission with an in-punch: leaves in the last hour -> OHP and no early going, leaves earlier than the hour -> early going for the difference, stays the whole shift -> P; **no in-punch -> ignored**; a night shift; waiting permission changes nothing. Existing tests unchanged (no input = identical results). Reader: the requests are read once per page and each person gets only their own; a failing read fails the page. Read service: only PENDING / APPROVED live rows; the range check.
- [x] **Step 2: Implement** the engine inputs (the same wrapper pattern as leave: `deriveDayCore` untouched where possible), the sentences (`day-explain.js`), the row / summary fields and the reader wiring.
- [x] **Step 3: Run later.**

### Task 4: Approval kinds, handlers and the approver source

**Files:**
- Modify: `src/features/approval/constants/document-kinds.js`, `src/features/approval/constants/approver-sources.js`, `src/features/approval/rules/approver-resolver.js`, `src/features/approval/services/subjectLoaders.js`, `src/features/approval/services/executionHandlers.js`, the workflow builder's source labels
- Test: `src/features/approval/test/document-kinds.test.js`, `approver-resolver.test.js`, `workflow-validation.test.js` (extend), `src/features/attendance-request/integration/attendance-request-approval.test.js`

**Interfaces:**
- Produces: kinds `MISSED_PUNCH`, `MISSED_PUNCH_L2`, `MISSED_PUNCH_L3`, `MISSED_PUNCH_MONTH` (subject type `attendance_regularization`) and `ONE_HOUR` (subject type `one_hour_permission`), all `moduleSubmits: true`; approver source `DEPT_INCHARGE_OR_HEAD` ("Incharge of the employee's department, or the HoD when there is none"): the incharges if any live incharge row has a usable person, else the HoD(s); the subject's own user is still removed; subject loaders (who / where / one-line summary with Emp No only); `executionHandlers` and `closeHandlers` entries that call the two services (Task 5).

- [x] **Step 1: Write the tests.** The kinds are registered and not directly submittable; the resolver: with an incharge only the incharge is returned, with none the HoD, with neither `missing` names the source, the applicant is never their own approver, the existing sources behave as before; the builder accepts the new source; the loaders return the subject without sensitive fields.
- [x] **Step 2: Implement** (resolver stays pure; the new source reuses `inchargeUsers` / `headUsers`).
- [x] **Step 3: Run later.**

### Task 5: The two services, repositories and actions

**Files:**
- Create: `src/features/attendance-request/services/regularizationService.js`, `oneHourService.js`, `myRequestsReadService.js`, `repositories/attendanceRequestRepository.js` (writes), `validations/attendance-request-validation.js`, `actions/attendance-request-actions.js`
- Test: `src/features/attendance-request/test/regularization-service.test.js`, `one-hour-service.test.js`, `my-requests-read-service.test.js`, `attendance-request-validation.test.js`, `attendance-request-actions.test.js`, `src/features/attendance-request/integration/regularization-flow.test.js`, `one-hour-flow.test.js`

**Interfaces:**
- Consumes: Tasks 2-4. Produces, for each of the two services: `preview(actor, input)` (writes nothing; the day as read now, deadline, nth, the approval steps, errors, warnings), `submit(actor, input)` -> `{ requestId, requestNo }` (inside `withTransaction`: lock the employment, plan, number, insert, `approvalService.start`, audit), `withdraw(actor, id)` (only the sender, through the engine), `cancel(actor, id)` (an approved one before its day, the employee; HR campus-wide is a later release), `applyApproved(conn, actor, request)` and `onRequestClosed(conn, actor, request, outcome)` for the handlers. `myRequestsReadService.getMyRequests(actor, query)` -> the employee's regularisations and permissions (by year, paginated) with the people each waits for. Actions wrap each with `runAction` and refresh `/hr/attendance`, `/hr/attendance/requests`, `/approvals`.

- [x] **Step 1: Write the tests.** Each service: refused without a linked employment; never accepts an employment id from the input; the plan's errors surface as validation messages; the kind chosen matches D1 (mock the counts); a head's own request; submit writes the row, the number, the approval start and the audit in one transaction; a second live request for the day is refused leaving no extra rows; withdraw only by the sender; an approved request marks APPROVED once (second call does nothing); rejected / returned / withdrawn frees the day; no workflow created for the kind -> the "No workflow created" message and nothing written. Integration: a regularisation goes HOD -> HR -> approved -> the sheet row reads MPP; a one-hour request approved -> OHP; the limits with real rows (7th in a year refused, 2nd in a month refused, a withdrawn one frees its place).
- [x] **Step 2: Implement** the services (same shape as `leaveApplicationService`), repository writes, zod schemas (shape only), actions.
- [x] **Step 3: Run later.**

### Task 6: The screens

**Files:**
- Create: `src/features/attendance-request/pages/my-requests-page.js`, `components/regularization-sheet.jsx`, `components/one-hour-sheet.jsx`, `components/my-requests-table.jsx`, `src/app/(portal)/(hr)/hr/attendance/requests/page.js`
- Modify: `src/features/attendance/components/my-attendance-days.jsx` (a day's "Request regularisation" / "Request one-hour permission" buttons and its request status), `src/constants/nav.js` ("My requests" under HRM -> Attendance, right `HR.MYATTEND.ACCESS`), `src/constants/test/hr-roster-menu.test.js`
- Test: `src/features/attendance-request/test/regularization-sheet.test.jsx`, `one-hour-sheet.test.jsx`, `my-requests-table.test.jsx`, `src/features/attendance/test/my-attendance-days.test.jsx` (extend), `src/constants/test/*` (menu)

**Interfaces:**
- Consumes: Task 5 actions. Produces: `RegularizationSheet({ defaultDate, today })` and `OneHourSheet({ defaultDate, today })` (the live preview on every valid change, Send enabled only when the server found no error, the server checks again), the My requests page (two buttons, the two lists, Withdraw), the buttons on My attendance rows (only for a day that can still be asked for).

- [x] **Step 1: Write the tests.** Each sheet: labels, required marks, the preview call on a valid change, errors shown and Send disabled, success toast and refresh, the date pre-filled from a day; the list: status badges, who it waits for, Withdraw only for the sender's waiting request, no Emp ID; My attendance: the buttons appear only on A / UA / missed-punch days within the deadline and on today / future working days, and a day with a request shows its status; the menu item exists with its right.
- [x] **Step 2: Implement** with shadcn parts and theme tokens only (`Sheet`, `Field`, `Select`, `Input`, `Textarea`, `Badge`, `Table`); the missed-punch sheet asks: which punch (In / Out / Both), the time came and / or left (`Input type="time"`), the reason.
- [x] **Step 3: Run later.**

### Task 7: End-to-end, documents and gates

**Files:**
- Create: `e2e/attendance-requests.spec.js`
- Modify: `doc/plan/design-hrm-attendance-requests.md` (status), `doc/plan/phase-1-platform-foundation.md`, `Version.MD`, `doc/plan/open-questions.md`

- [x] **Step 1: Write the e2e spec** (written, not run; seed straight to the tables like `e2e/leave-follow-up.spec.js`: an employee with a login, a head, last month's published roster with a missed punch, a future working day, retired-style workflows for the kinds): the employee opens a missed-punch day, sees the preview (deadline, "1 of 6", the steps), sends it; the head and HR approve in the inbox; the day reads MPP; a day after the deadline is refused with its last day; a one-hour request for a future day shows "2 of 6" after one is used, is approved by the incharge (or the head when there is none) and the sheet reads OHP only when the employee punched in; a login with no linked person is told so.
- [x] **Step 2: Documents.** Design doc status, phase checklist line, `Version.MD` in plain words (the two forms, the matrix, MPP / OHP, the deadline, the limits, that **workflows for the five kinds must be created by HR** and migration `0083` applied), `open-questions.md` section C1-C5 with the answers.
- [x] **Step 3: Gates.** `npm run lint` and `NODE_ENV=production npm run build`; **one** fresh reviewer (opus) with this plan's Review Focus; fix Critical / Important; final report: files changed, migration `0083` **not applied** (`npm run db:migrate`), decisions D1-D6, tests written and **not run** with the commands, deferred minors, rulings.

## Self-review

- **Coverage of the request:** the missed-punch form (Tasks 2, 5, 6), the one-hour form (same), approval (Task 4), the sheet effect (Task 3). Policy rows: deadline, matrix, month rule, head rule, lock, 6 a year, 1 a month, after reporting, approver (C4).
- **Names:** `chooseMissedPunchKind`, `employeeYear`, `planRegularization`, `planOneHour`, `attendanceRequestReadService.listForMany`, `DEPT_INCHARGE_OR_HEAD` are spelled the same in every task.
- **Size:** seven tasks. If you want one form first, Tasks 1-6 split cleanly: the one-hour form needs only Tasks 1, 2 (its half), 3 (its half), 4 (the source and its kind), 5, 6.
