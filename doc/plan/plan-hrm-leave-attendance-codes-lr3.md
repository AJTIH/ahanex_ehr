# Leave on the attendance sheets (LR3): HR's leave codes and "UA" — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A day of **approved leave** shows HR's leave code (CL, EL, SL, ML, LWP, ESI, HCL, HDCL ...) instead of "Absent" on My attendance, Team attendance and the Attendance report; a duty day with no punch, no leave and no regularisation in time shows **UA** (unauthorised absence).

**Architecture:** All three screens already read one month through one place (`attendanceMonthReader` -> `buildRows` -> `deriveMonth` / `deriveDay`). This plan adds one read of the approved / waiting leave days of a page of employees (a small read service owned by the leave module, like `rosterReadService`), passes those days into the same engine, and teaches the engine three new day statuses and the UA code. Nothing is stored: statuses are still worked out when a page opens. The leave type -> attendance code mapping is **three optional columns on the leave type** (a master HR can edit), seeded from HR's code list.

**Tech Stack:** Next.js 16 (JavaScript), MySQL 8 via `mysql2/promise`, zod, React 19 + shadcn/ui, vitest.

**Spec:** [`design-hrm-leave-requests-and-approval.md`](./design-hrm-leave-requests-and-approval.md) ("Attendance link", assumption A12 for UA) and [`design-hrm-attendance-punches.md`](./design-hrm-attendance-punches.md). Leave days come from `leave_application_days` (migration `0080`, applied). The attendance code list is HR's (`HR_CODE_LABEL`, 2026-11-25).

## Global Constraints

- CLAUDE.md rules 1-17. Server code only reads; **no attendance value is stored** (rule 7 stays: leave history is the applications and the ledger). Employees by **Emp No** only.
- The day engine (`day-status.js`, `day-explain.js`, `month-view.js`) stays **pure** (no I/O; the clock is `nowMs`). The master's worked examples and the screens call the same code, so a day can never read differently in two places.
- **Existing behaviour must not change** for a day with no leave: every current `day-status`, `month-view`, `day-explain`, `rule-examples` and component test keeps passing unchanged, except the one place a changed absent code is asserted (A -> UA only after the time to regularise has passed, see Task 2).
- Every list stays one bounded page; the leave read is **one query per page of people** (never one per person).
- shadcn only, theme tokens only (no hard-coded colours), light / dark, mobile width; the sheet's legend and tiles stay readable at narrow width.
- **Schema change (3 nullable columns on `leave_types`) is shown to the owner before use:** migration `0081` is created, **not applied**. No new npm package.
- **Tests are written, never run** (CLAUDE.md). Every test step says "write"; the commands are reported at the end. No browser / Playwright.
- Final gates: `npm run lint`, `NODE_ENV=production npm run build`, `Version.MD` entry under `## [Unreleased]`, phase checklist line, design-doc status note.

## Decisions taken in this plan (owner may overrule; each is also in `open-questions.md` with an example)

- **D1 The mapping is a master on the leave type**, not a constant: columns `attendance_code` (a full day of leave), `half_day_code` (half a day of leave, the person worked the other half) and `half_day_no_punch_code` (half a day of leave and no punch at all). A column left empty falls back to the leave type's own code (so conference `CNFL`, special leave `SLP` / `SLW` appear as themselves and HR can give them another code on the Leave types screen). Editable by `HR.LEAVETYPE.EDIT`, audited with the existing leave-type events.
- **D2 Seeded codes (from HR's list):** CL: `CL` / `HCL` / `HDCL`; AL: `EL` / `EL` / `EL` (HR's list has no half-day annual code); SL: `SL` / `HSL` / `HDSL`; LWP: `LWP` / `HD` / `HD`; ML: `ML`; ESI: `ESI`; CO: `COFF`. Types not listed keep their own code. The seed and the migration fill only a type whose three columns are all empty, so an HR edit is never overwritten.
- **D3 Approved leave wins over the duty plan and over punches** on its day (the application's day rows already decided which days are leave; a maternity leave also covers holidays and weekly offs). Punches on a leave day are still listed in the day's details. A **waiting** (not yet approved) application never makes a day "leave": the day keeps reading A, with the note "A leave application for this day is waiting for approval", and **never becomes UA while an application is waiting** (the delay is the approvers', not the employee's).
- **D4 Half-day leave:** with punches the day reads the half-day code (for example `HCL`) and **no late / early penalty is applied** to a half-day leave day (the shift is only half worked); with no punch once the day's window has passed it reads the "no punch" code (for example `HDCL`); before that it is "In progress" / "Upcoming" as today.
- **D5 UA (unauthorised absence):** a duty day that reads Absent, or a Missed punch treated as an absence, turns from `A` to **`UA`** once **today is after** the earlier of (the day + the rule's "regularise within N days", default 2) and (the 1st of the next month), unless an application for that day is waiting. This is the policy's own deadline (A12). UA is a **code only**: no deduction is made here (that is payroll). The status stays Absent / Missed punch; the row's code, label and sentence say "Unauthorised absence".
- **D6 Summary and team figures:** the month summary gains `leaveTenths` (days of leave, shown "2.5 days") and `unauthorised` (the Absent days that are UA; `absent` still counts all absences) and `missedUnauthorised` (the Missed-punch days that are UA, shown apart so "of which N UA" under Absent stays true). Team attendance and the Attendance report get a **Leave** column and show "of which N UA" under Absent.

## Review Focus

- **A day of leave with punches, a roster that changed after the leave was approved, a maternity leave over a holiday / weekly off:** the leave code shows; nothing is counted twice (not also Present, not also Absent). Pinned in Task 2.
- **Half day leave:** punches -> `HCL`, no punch after the window -> `HDCL`, never a late / early deduction; a half day of annual leave with no HR code still shows a code. Pinned in Task 2.
- **UA boundaries:** absent on the 31st (deadline = the 1st), absent on the 10th (deadline = the 12th with the default 2 days), the exact day after the deadline, a waiting application, a missed punch under "flag only" (never UA). Pinned in Task 2.
- **A page of people with leave on different days, some with none:** one query, each person gets only their own days; an employee outside the page / month gets nothing. Pinned in Task 3.
- **Cancelled / rejected / withdrawn leave** stops being leave on the sheet at once (only APPROVED and PENDING applications' live day rows are read). Pinned in Task 3.
- **Existing sheets without leave** read exactly as before (the leave input is empty): pinned by the unchanged existing tests plus one "no leave -> same rows" test in Task 2.

---

### Task 1: Migration `0081` and the three code columns on the leave type

**Files:**
- Create: `database/migrations/0081_leave_type_attendance_codes.sql`
- Modify: `database/seeds/leave-masters.js`, `src/features/leave-type/repositories/leaveTypeRepository.js`, `src/features/leave-type/services/leaveTypeService.js`, `src/features/leave-type/validations/leave-type-validation.js`, `src/features/leave-type/components/leave-type-form.jsx`, `src/features/leave-type/components/leave-type-info-dialog.jsx`
- Test: `src/features/leave-application/integration/leave-attendance-code-schema.test.js`, `src/features/leave-type/test/leave-type-validation.test.js`, `leave-type-service.test.js`, `leave-type-form.test.jsx`

**Interfaces (produces):**
- Columns on `leave_types`: `attendance_code VARCHAR(8) NULL`, `half_day_code VARCHAR(8) NULL`, `half_day_no_punch_code VARCHAR(8) NULL` (after `requires_director`); the migration fills them by an `UPDATE ... WHERE code = ... AND all three are NULL` for the codes of D2 (existing campuses).
- Leave type snapshot / inputs gain `attendanceCode`, `halfDayCode`, `halfDayNoPunchCode` (each `string | null`): zod `z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{1,8}$/, "Use up to 8 capital letters, digits or hyphens.")`, empty string -> `null`, default `null`; written by the repository's insert / update and audited (old / new) by the existing leave-type events; read in `COLUMNS`.
- Form: three optional `Input`s in a "Attendance sheet codes" group (shadcn `Field` / `FieldLabel` / `FieldError`), hint text "Shown on the attendance sheet for a day of this leave. Empty = the leave type's own code."
- Seed (`seedLeaveMasters`): after the types are inserted, `UPDATE leave_types SET attendance_code = ?, half_day_code = ?, half_day_no_punch_code = ? WHERE campus_id = ? AND code = ? AND attendance_code IS NULL AND half_day_code IS NULL AND half_day_no_punch_code IS NULL` for each type of D2.

- [ ] **Step 1: Write the migration** in the style of `0080` (header: what / why / tables; **do not apply it**).
- [ ] **Step 2: Write the tests (not run):** schema integration (the three columns exist, are NULL by default for a new type; the migration's fill is visible for CL / AL / SL / LWP / ML / ESI / CO when present and a type with a code already set is left alone); validation (upper-cases, trims, `""` -> `null`, refuses 9 characters, `"c l"` and `"é"`; omitted -> `null`); service (insert / update write the three values, the audit row carries old and new); form (the three fields round-trip into `createLeaveTypeAction` / `updateLeaveTypeAction`; an invalid code shows a `FieldError`).
- [ ] **Step 3: Implement** the repository, service, validation, form, info-dialog sentence and seed changes.
- [ ] **Step 4: Verify** `npm run lint`. Report the vitest commands and the integration command.

---

### Task 2: The engine — leave days, half days and UA (pure)

**Files:**
- Modify: `src/features/attendance/constants/attendance-rule-constants.js`, `src/features/attendance/rules/day-status.js`, `src/features/attendance/rules/day-explain.js`, `src/features/attendance/rules/month-view.js`
- Create: `src/features/attendance/rules/unauthorised.js`
- Test: `src/features/attendance/test/day-status.test.js`, `day-explain.test.js`, `month-view.test.js`, `unauthorised.test.js`

**Interfaces:**
- Constants: `DAY_STATUS` gains `ON_LEAVE`, `HALF_LEAVE`, `HALF_LEAVE_NO_PUNCH`; `STATUS_LABEL` ("On leave", "Half day leave", "Half day leave, no punch"); `STATUS_TONE_CLASS` / `ROW_TINT_CLASS` (neutral badge, `bg-primary/10` tint for the three); `HR_CODE_LABEL` gains `UA: "Unauthorised absence"` (marked `*`) and the leave codes it already lists are marked `*` too (CL, HCL, HDCL, SL, HSL, HDSL, EL, ML, LWP, ESI, COFF, HD).
- `unauthorised.js`: `firstOfNextMonth(iso: string): string`; `regulariseDeadline(date: string, withinDays: number): string` = the earlier of `addDays(date, withinDays)` and `firstOfNextMonth(date)`; `isUnauthorised({ date, withinDays, todayIst, waitingLeave }): boolean` = `!waitingLeave && todayIst > regulariseDeadline(date, withinDays)`. Dates are `YYYY-MM-DD` text (use `addDays` from `@/features/leave-balance/rules/dates`).
- `deriveDay({ ..., leave, waitingLeave })` — `leave: null | { tenths: 10 | 5, name: string, code: string, halfCode: string, halfNoPunchCode: string }` (codes already resolved with the fallback of D1; `waitingLeave: boolean`). Results gain `leaveCode: string | null`, `leaveName: string | null`, `leaveTenths: number`, `unauthorised: boolean`, `waitingLeave: boolean`. Behaviour:
  - `leave.tenths === 10` -> `blank(ON_LEAVE, { leaveCode: leave.code, leaveName, leaveTenths: 10, punchCount })` whatever the plan or the punches (D3); the plan's own statuses (week off, holiday, not rostered) are not used for that day.
  - `leave.tenths === 5` -> the day's punch search runs as today; with **at least one cluster** and the window closed (`nowMs > window.to`) or the shift ended: `HALF_LEAVE` (code `halfCode`, **no late / early / deduction**, `inMs` / `outMs` kept); with **no cluster** and the window closed: `HALF_LEAVE_NO_PUNCH` (code `halfNoPunchCode`); otherwise `IN_PROGRESS` / `FUTURE` exactly as today.
  - A day with `waitingLeave` keeps its normal status; if it is Absent or an absence-treated Missed punch, `unauthorised` is `false`.
  - For `ABSENT`, and `MISSED_PUNCH` when `rules.missedPunchTreatment !== "FLAG_ONLY"`: `unauthorised = isUnauthorised({ date, withinDays: rules.regularizeWithinDays ?? 2, todayIst: <India date of nowMs>, waitingLeave })`.
- `statusCodeOf(status, { planKind, missedPunchTreatment, unauthorised = false, leaveCode = null })`: `ON_LEAVE` / `HALF_LEAVE` / `HALF_LEAVE_NO_PUNCH` -> `leaveCode`; `ABSENT` -> `unauthorised ? "UA" : "A"`; `MISSED_PUNCH` -> `FLAG_ONLY ? "MP" : unauthorised ? "UA" : "A"`; every other mapping unchanged.
- `deriveMonth` summary gains `leaveTenths` (sum over `ON_LEAVE` and `HALF_LEAVE` / `HALF_LEAVE_NO_PUNCH` rows) and `unauthorised` (count of days with `unauthorised`); `absent` is unchanged (counts Absent days). `present` is unchanged (a half-leave day counts as present only when it is `HALF_LEAVE`: add `HALF_LEAVE` to the came-to-work set).
- `explainDay` sentences: `ON_LEAVE` -> `"On <leaveName>."`; `HALF_LEAVE` -> `"Half day of <leaveName>; you worked the other half."`; `HALF_LEAVE_NO_PUNCH` -> `"Half day of <leaveName> and no punch for the other half."`; `ABSENT` with `unauthorised` -> `"Unauthorised absence: no punch, no leave and nothing regularised in the time allowed."`; `ABSENT` with `waitingLeave` -> `"Absent so far: a leave application for this day is waiting for approval."`; Missed punch with `unauthorised` -> `"Missed punch: unauthorised absence, not regularised within <N> days."`.
- `buildRows({ ..., leaveDays = [] })` — `leaveDays: Array<{ date, tenths: 10 | 5, status: "APPROVED" | "PENDING", typeCode: string, typeName: string, attendanceCode: string | null, halfDayCode: string | null, halfDayNoPunchCode: string | null }>`: for each date an APPROVED row becomes the `leave` of that day (a code left `null` falls back to `typeCode`; `halfDayCode` falls back to `attendanceCode ?? typeCode`; `halfDayNoPunchCode` falls back to `halfDayCode ?? attendanceCode ?? typeCode`), a PENDING row sets `waitingLeave`. Each row gains `leave: { name, code, tenths } | null`, `waitingLeave`, `unauthorised`, `codeLabel: string | null` (the leave type's name when the code is not in `HR_CODE_LABEL`, so the legend can explain it) and its `statusCode` uses the new `statusCodeOf`; the summary gains `leaveDays: string` (e.g. `"2.5"`, from `leaveTenths`) and `unauthorised`. The day list `punches` of a leave day are still shown.

- [ ] **Step 1: Write the tests (not run)** with exact values (dates are Indian-calendar days, `nowMs` fixed): **day-status** — a full leave day with punches and a roster weekly off both read `ON_LEAVE` with the code and no `PRESENT` / `WORKED_ON_OFF`; a half day with punches reads `HALF_LEAVE` and has `deductionDays` 0 even when the in punch is 40 minutes after the shift start; a half day with no punch before the window closes is `IN_PROGRESS`, after it `HALF_LEAVE_NO_PUNCH`; a day with no leave is byte-for-byte the old result (`leave: null`). **unauthorised** — `regulariseDeadline("2027-03-31", 2) === "2027-04-01"`, `("2027-03-10", 2) === "2027-03-12"`, `("2027-12-30", 2) === "2028-01-01"`; `isUnauthorised` is false on the deadline day and true the day after, false with `waitingLeave`. **deriveDay / deriveMonth** — absent on 2027-03-10 read on 2027-03-12 -> code `A`, on 2027-03-13 -> `UA` (`unauthorised` true, status still `ABSENT`); a missed punch under `FLAG_ONLY` is `MP` forever; `summary.unauthorised` counts only UA days while `summary.absent` counts both; `summary.leaveTenths` = 10 + 5 for a full and a half day. **month-view** — `buildRows` with an APPROVED CL day and an AL day with a null code (fallback `AL`) and a conference day with null codes (fallback `CNFL`, `codeLabel` the type name), a PENDING day (row `waitingLeave`, code `A`), no leave input (rows equal the old output for the existing fixtures). **day-explain** — each new sentence above.
- [ ] **Step 2: Implement** the constants, `unauthorised.js`, the engine, the sentences and `buildRows`; keep every function pure and its existing signature backward compatible (`leave` / `waitingLeave` / `leaveDays` optional).
- [ ] **Step 3: Verify** `npm run lint`. Report `npx vitest run src/features/attendance/test/day-status.test.js src/features/attendance/test/day-explain.test.js src/features/attendance/test/month-view.test.js src/features/attendance/test/unauthorised.test.js src/features/attendance/test/rule-examples.test.js`.

---

### Task 3: Reading the leave days of a page of people

**Files:**
- Modify: `src/features/leave-application/repositories/leaveApplicationRepository.js`
- Create: `src/features/leave-application/services/leaveDayReadService.js`
- Test: `src/features/leave-application/test/leave-day-read-service.test.js`, `src/features/leave-application/integration/leave-day-read.test.js`

**Interfaces:**
- `leaveApplicationRepository.listAttendanceDays(employmentIds: number[], from: string, to: string, conn?): Promise<Array<{ employmentId, date, tenths: 10 | 5, status: "APPROVED" | "PENDING", typeCode, typeName, attendanceCode, halfDayCode, halfDayNoPunchCode }>>` — live (`is_active = 1`) `LEAVE` / `HALF_LEAVE` day rows of applications with status `APPROVED` or `PENDING` whose employment is in the list and whose date is in `[from, to]`; the leave type is the **day's** `leave_type_id` (so a day converted to annual leave reads as annual); ordered by employment then date; `LIMIT 20000`; an empty list returns `[]` without a query; at most 5,000 ids.
- `leaveDayReadService.listForMany(employmentIds, from, to): Promise<Map<number, Array<{ date, tenths, status, typeCode, typeName, attendanceCode, halfDayCode, halfDayNoPunchCode }>>>` — read-only, **no authorization** (the caller has already decided which people the actor may see, as `rosterReadService` does); validates the dates (`YYYY-MM-DD`, `from <= to`, at most 62 days) like the roster read.

- [ ] **Step 1: Write the unit test (not run)** (repository mocked): groups rows by employment, an employment with no leave is absent from the map (the caller treats it as none), a bad date or a range over 62 days is `VALIDATION_ERROR`, an empty id list returns an empty map and calls nothing.
- [ ] **Step 2: Write the integration test (not run)** on `chams_test` (the fixtures of `leave-application-flow.test.js` are the model): an approved application's days are returned with the type's codes; a pending one is returned with status `PENDING`; a rejected, withdrawn and cancelled one is not; a day converted to annual leave carries the annual type; a page of two employees gets only their own days from **one** call; a holiday / weekly-off day row of an application (kind not LEAVE) is not returned.
- [ ] **Step 3: Implement** the repository function and the read service.
- [ ] **Step 4: Verify** `npm run lint`. Report the unit and integration commands.

---

### Task 4: Wiring the month reader (My attendance, Team attendance, Attendance report)

**Files:**
- Modify: `src/features/attendance/services/attendanceMonthReader.js`
- Test: `src/features/attendance/test/attendance-month-reader.test.js`, `src/features/attendance/test/my-attendance-service.test.js`, `team-attendance-core.test.js` (mocks only), `src/features/attendance/integration/leave-on-attendance.test.js`

**Interfaces:**
- `readEmployeeMonth` and `readTeamSummaries` each call `leaveDayReadService.listForMany(ids, bounds.first, bounds.last)` **in the same `Promise.all`** as the roster / punch reads (one call for the whole page in `readTeamSummaries`) and pass each person's days to `buildRows({ ..., leaveDays })`. Their return shapes are unchanged except that `rows[i]` and `summary` carry the new fields of Task 2. No change to authorization: these functions still do none (the callers decide).

- [ ] **Step 1: Write the unit tests (not run)** (the existing mocks gain `leaveDayReadService.listForMany`): one call per page for the team list, one call for an employee's month; a person with a leave day gets the code in their rows and `summary.leaveDays`; a person with none is unchanged; the mock being called with the person ids and the month bounds; a failing leave read fails the page (no silent "Absent").
- [ ] **Step 2: Write the integration test (not run)** on `chams_test`: an employee with a published roster day, an approved leave on it (and a pending one on another day) -> `readEmployeeMonth` returns code `CL` (or the type's code) on the first and `A` with `waitingLeave` on the second; a half-day application with one punch -> `HCL`-style code and no deduction; an absent past day older than the deadline -> `UA`; cancelling the application (service call) makes the sheet read `A` / `UA` again.
- [ ] **Step 3: Implement** the wiring.
- [ ] **Step 4: Verify** `npm run lint`. Report the commands.

---

### Task 5: The screens — tiles, legend, details, team table

**Files:**
- Modify: `src/features/attendance/components/my-attendance-summary.jsx`, `my-attendance-days.jsx` (legend and day dialog), `team-attendance-table.jsx`
- Test: `src/features/attendance/test/my-attendance-summary.test.jsx`, `my-attendance-days.test.jsx`, `team-attendance-table.test.jsx`

**Interfaces:**
- `MyAttendanceSummary`: a **Leave** tile (`data-testid="tile-leave"`, value `summary.leaveDays` with the note "days of approved leave") and, when `summary.unauthorised > 0`, a destructive **Unauthorised** tile (`tile-unauthorised`, value the count, note "absent days not regularised in time"); the existing tiles are unchanged (the grid gets one more column step).
- `MyAttendanceDays`: the `StatusChip` code is whatever `row.statusCode` is (UA, CL, HCL ...); the **legend** lists, in HR's order, the codes of `HR_CODE_LABEL` that appear, **then** any other code that appears with its `row.codeLabel` (the leave type's name), so a fallback code such as `CNFL` is explained; a row with `waitingLeave` shows a small "Leave waiting for approval" text under the status in its day dialog and on the narrow card; the day dialog shows `row.leave.name` and the sentence; a leave day's punches stay in the list.
- `TeamAttendanceTable` (used by Team attendance and the Attendance report): a **Leave** column (`summary.leaveDays`, shown "—" when 0) after Absent, and under the Absent figure the muted text "of which N UA" when `summary.unauthorised > 0` (also in the narrow card layout); `colSpan` of the "Not employed in this month" cell goes from 8 to 9.

- [ ] **Step 1: Write the component tests (not run):** the Leave tile shows "2.5" and the Unauthorised tile only when the count is above 0; the legend lists `UA` with "Unauthorised absence", `CL` with its HR words and a fallback `CNFL` with the leave type's name, and omits codes that do not appear; a waiting-leave row shows its note; the team table shows the Leave column value and "of which 1 UA" for a person with a UA day and neither for a person without; the "Not employed in this month" row spans 9 columns.
- [ ] **Step 2: Implement** the three components (shadcn parts only; theme tokens only).
- [ ] **Step 3: Verify** `npm run lint`. Report `npx vitest run src/features/attendance/test`.

---

### Task 6: End-to-end, documents and gates

**Files:**
- Create: `e2e/leave-on-attendance.spec.js`
- Modify: `doc/plan/design-hrm-leave-requests-and-approval.md` (status: LR3 built; the "Attendance link" section matches D1-D6), `doc/plan/phase-1-platform-foundation.md`, `Version.MD`, `doc/plan/open-questions.md`; the comment above `HR_CODE_LABEL` (which codes the screen now produces)

- [ ] **Step 1: Write the e2e spec (not run)** in the style of `e2e/my-attendance.spec.js` and `e2e/leave-requests.spec.js`: seed (straight to the tables) an employee linked to a login, a published roster day two days ago, an approved leave application row with its day row on another past day (status `APPROVED`, `leave_type_id` of a type with `attendance_code = 'CL'`), a waiting one, and an absent day older than the deadline; sign in as the employee, open My attendance for the month: the approved day shows **CL** with "Casual leave" in the legend, the waiting day shows **A** and "waiting for approval", the old absent day shows **UA**, and the Leave tile reads "1.0".
- [ ] **Step 2: Docs.** Update the design doc, the phase checklist and the `HR_CODE_LABEL` comment; add the `Version.MD` entry in plain words (leave on My attendance / Team attendance / Attendance report with HR's codes, half days, **UA** after the time to regularise, new Leave and Unauthorised tiles and a Leave column, the three code fields on the Leave types screen, migration `0081` **not applied**, tests written not run; what is not in this release: on-duty, regularisation requests and payroll deductions).
- [ ] **Step 3: Gates.** Run `npm run lint` and `NODE_ENV=production npm run build`; both must pass. Final report: files changed, migration `0081` **not applied** (command), decisions D1-D6, tests written and **not run** with the unit, integration and e2e commands.
