# Payroll by department Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (inline; see "Execution" at the end for why) or superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the department the unit of payroll: its own month lock, pre-check, run, review and Finalise, with one payslip per person per month paid by their last department, data scope by department, and a "Start all clean departments" action.

**Architecture:** `payroll_periods` gets one row per (department, month). The one guard (`payrollLockGuard`) keeps its API; per-employee checks resolve the person's **paying department** of each month and test that department's row. Run, pre-check, calculation, review and screen are re-keyed from organization to department. Three delivery slices, each leaving the Payroll screen working.

**Tech Stack:** Next.js 16 (JS only), MySQL 8 via `mysql2` (no ORM), zod, vitest (unit, jsdom, integration on `chams_test`), Playwright, shadcn/ui.

**Spec:** `doc/plan/design-hr-payroll-by-department.md` (approved by the owner 2026-11-26). It amends `doc/plan/design-hr-payroll-generation.md`.

## Global Constraints

- Layering Controller (server action) -> Service -> Repository; business rules and authorization in services, SQL only in repositories; one `withTransaction`; audit in the same transaction with **ids, month and action, never an amount**.
- A `payroll_periods` row exists **only while a month is Locked or Finalised** (no row = Open). The guard is the **only** place that decides "month closed" and reads with `FOR SHARE`.
- Money is `DECIMAL`; employees are shown by **Emp No only** (never Emp ID); lists are paginated and bounded; JavaScript only, no TypeScript; shadcn components (ask before installing any package).
- Migration `0085` is **not applied** until the owner approves it (`npm run db:migrate`). The real database has no payroll rows (checked 2026-11-26).
- **Do not run `git add` / `git commit`** (the user commits). Tests: write them all; **run them only when the owner has approved** (CLAUDE.md). `NODE_ENV=production` for `npm run build`.
- `src/features/payroll/`, migration `0084` and the employee services named in Task 5 are **other sessions' files**: read the current file before every edit, keep their style, change only what the task names.
- Integration and e2e both rebuild/drop `chams_test`: never run them at the same time.

## Plan rulings (made while planning; owner to review)

- **Slice order differs from design section 5.** A migration with `department_id NOT NULL` breaks start, run, review and the screen at once (all keyed by organization), and the working Payroll screen must not be removed. So slice 1 carries the department-keyed engine **and a Department picker**; slice 2 is scope-by-department with ancestors plus "Start all"; slice 3 is the department list. Cost if wrong: slice 1 is larger than the design said.
- **Roster guard (design 4.6 said "checked against that department"):** a roster of department D for month M is refused if D has a row for M **or any department that pays a person on that roster has one**, because a person rostered in D may be paid by another department after a move.
- **Attendance rules in the calculation** use the organization of the paying department for the whole month (the person is one line).
- **A change that moves a person into a department** is refused when the target department has **any** row in the range (conservative: it need not become the payer).
- **"Previous month Finalised" (design 4.2)** is not enforced by today's start (Finalise is switched off, so no month is ever Finalised); the plan keeps parity per department (only one Locked month per department, `OTHER_MONTH_LOCKED`) and adds the rule when Finalise is built.

## Review Focus (input classes the plan's task tests must pin)

1. Two concurrent starts of the same department and month leave exactly one row (Task 8).
2. A person who moves mid-month is in exactly one department's run: counted once, never twice or missed (Tasks 2, 7).
3. A write about that person is refused only by their **paying** department's lock; the old department's lock alone does not refuse it (Task 4).
4. A backdated transfer is refused when the old or the new paying department is Locked or Finalised; a hire into Housekeeping while Nursing is Locked is allowed (Task 5).
5. A holiday of an organization is refused while any of its departments is Locked; Housekeeping's roster is allowed while Nursing is Locked (Tasks 4, 5).
6. A user scoped to Nursing cannot start, cancel, list or open Housekeeping, and sees Nursing's child departments (Tasks 8, 10).

---

# Slice 1: department-keyed engine and a Department picker

### Task 1: Migration 0085 and schema test

**Files:**
- Create: `database/migrations/0085_payroll_periods_by_department.sql` (number: confirm no one took it; else the next free)
- Test: `src/features/payroll/integration/payroll-department-schema.test.js`

**Interfaces:**
- Produces: `payroll_periods.department_id BIGINT UNSIGNED NOT NULL` (FK `departments`), UNIQUE `uk_payroll_periods_dept_month (department_id, period_month)` replacing `uk_payroll_periods_org_month`, INDEX `idx_payroll_periods_org_month (organization_id, period_month)`; `payroll_period_events.department_id BIGINT UNSIGNED NOT NULL` (FK) with INDEX `idx_payroll_period_events_dept (department_id, period_month, id)`.

- [ ] **Step 1: Write the failing schema test** (information_schema + inserts), names: `payroll_periods has a NOT NULL department_id with a foreign key`; `the unique key is department and month, so two departments of one organization can both lock the same month`; `a second row for the same department and month is refused with ER_DUP_ENTRY`; `payroll_period_events has a NOT NULL department_id`.
- [ ] **Step 2: Run it, expect FAIL:** `npm run test:integration -- src/features/payroll/integration/payroll-department-schema.test.js` -> FAIL (column missing).
- [ ] **Step 3: Write the migration** with the header the other migrations use (what/why/tables). It **refuses with a plain message if `payroll_periods`, `payroll_period_events` or `payroll_run_lines` hold any row** (nothing is deleted or guessed); how to refuse is the builder's call after reading `database/migrate.js`. Drop the old unique key only after the new one exists.
- [ ] **Step 4: Run the test, expect PASS.** Do **not** apply to the real database.

### Task 2: The paying-department rule

**Files:**
- Create: `src/features/payroll/rules/paying-department.js`, `src/features/payroll/repositories/payrollPayingDepartment.js`
- Test: `src/features/payroll/test/paying-department.test.js`, `src/features/payroll/integration/payroll-paying-department.test.js`

**Interfaces:**
- Produces (pure): `lastEmployedDay(term: { leftOn: string|null, termEnd: string|null, status: string, endedOn: string|null }, bounds: { first: string, last: string }): string` = **exactly the `to` of `termWindow` in `payrollCalcService.js`**: the earliest of `bounds.last`, `leftOn`, `termEnd` (only when `status !== "ACTIVE"`) and the employment's `endedOn`, ignoring nulls. The paying department is the one the calculation counts last, so the two must never disagree (read `termWindow` and `payLineRules.readEnd` first).
- Produces (pure): `payingAssignment(assignments: Array<{ assignmentId: number, departmentId: number, organizationId: number, from: string, to: string }>, bounds, lastDay: string): object | null` = the assignment with the latest `from` (then highest `assignmentId`) that overlaps `[bounds.first, lastDay]`, or null.
- Produces (SQL): `payingDepartmentSql(termAlias: string, employmentAlias: string): string` (a scalar subquery on `employment_assignments`; the term alias is an `employees` row, the employment alias its `employments` row, as `EMPLOYEES_FROM` in `payrollRunRepository.js` already joins them) and `payingDepartmentParams({ first, last }): unknown[]` (the values for the placeholders in the order the fragment uses them), so every query selects "terms paid by department D in month M" the same way. The rule is exactly the pure function's: the latest assignment overlapping `[first, lastEmployedDay]`, ordered by `effective_from` then `id`, descending.

- [ ] **Step 1: Write failing unit tests**, names and assertions: `Rani moves from Nursing to ICU on 12 Oct: paying department is ICU`; `a person who leaves on 20 Oct is paid by the department of their assignment on 20 Oct`; `an employment that ended on 18 Oct counts to 18 Oct`; `termEnd counts only when the term is not ACTIVE`; `a person who moves on 20 Oct and leaves on 15 Oct is paid by the department they left from`; `a person who joins on 25 Oct with one assignment is paid by it`; `no assignment overlapping the month gives null`; `lastEmployedDay uses leftOn before termEnd and never goes past the month's last day`.
- [ ] **Step 2: Write the failing integration test** `the SQL fragment and the pure function agree for every case above, on real rows` and `a term is selected by exactly one department` (sum over all departments of the organization of "paying people" equals the number of terms overlapping the month).
- [ ] **Step 3: Implement** the three exports. Run `npx vitest run src/features/payroll/test/paying-department.test.js` -> PASS; then the integration file -> PASS.

### Task 3: Period repository by department

**Files:**
- Modify: `src/features/payroll/repositories/payrollPeriodRepository.js`
- Test: `src/features/payroll/integration/payroll-period-repository.test.js` (update)

**Interfaces:**
- Produces: `toPeriod` gains `departmentId`; `findDepartment(departmentId, conn?) -> { id, organizationId, campusId, name } | null`; `findPeriod / findPeriodForUpdate / findPeriodForShare(departmentId, month, conn)`; `insertLocked({ campusId, organizationId, departmentId, month, startedBy }, conn) -> periodId`; `anyLockedFor(departmentId, conn)`; `listPeriodsOfDepartment(departmentId, limit?, conn?) -> [{ month, status }]`; `listPeriodsOfOrganization(organizationId, limit?, conn?) -> [{ departmentId, month, status }]`; `insertEvent({ periodId, campusId, organizationId, departmentId, month, event, actorId, reason? }, conn)`; `listDepartmentPeriodsInRangeForShare(departmentId, fromMonth, toMonth, conn) -> Period[]` (FOR SHARE, at most 120); `assignmentSpansOf(owner: { employeeId } | { employmentId }, from, to, conn) -> [{ assignmentId, employeeId, departmentId, organizationId, from, to }]` (replaces `organizationSpans`).
- Unchanged and still organization-wide: `findPeriodInRangeForShare(organizationId, ...)` (any department of the organization), `findCampusPeriodInRangeForShare`, the job reads (`claimNextForUpdate`, `setJob*`, `requeueRunning`, `deleteOpenable`).

- [ ] **Step 1: Update the integration test first**: `two departments of one organization each hold a period for the same month`; `findPeriod is per department`; `findPeriodInRangeForShare(organizationId) sees any department's period`; `assignmentSpansOf returns the department and organization of each span, clipped to the range`.
- [ ] **Step 2: Run, expect FAIL**, then implement the signatures above (keep `COLUMNS` in step). **Step 3: Run, expect PASS.**

### Task 4: The guard by paying department

**Files:**
- Modify: `src/features/payroll/services/payrollLockGuard.js`, `src/features/payroll/test/lock-conn.js`
- Test: `src/features/payroll/test/payroll-lock-guard.test.js` (update), `src/features/payroll/integration/payroll-lock-guard-department.test.js` (new)

**Interfaces:**
- Consumes: Task 2 (`payingDepartmentSql`, `payingAssignment`), Task 3 (`assignmentSpansOf`, `listDepartmentPeriodsInRangeForShare`).
- Produces, **signatures unchanged, behaviour changed**: `assertMonthOpenForEmployee(conn, employeeId, date)`, `assertRangeOpenForEmployee(conn, employeeId, from, to)`, `assertRangeOpenForEmployment(conn, employmentId, from, to)`: for each month the range touches, work out which department pays the person (per term), and refuse (`lockedError(month)`) when **that** department has a row for that month. Algorithm (a fast path first, so the common case costs few reads): (1) `assignmentSpansOf(owner, firstDayOf(fromMonth), lastDayOf(toMonth), conn)` over **whole months, not the clipped range**, because the paying department of a month depends on the person's assignments across the whole month (a leave on 5 Oct is protected by ICU's lock when she moved to ICU on 12 Oct); none -> return. (2) The distinct departments of those spans are the candidates: read each one's rows with `listDepartmentPeriodsInRangeForShare`; none -> return. (3) For each (candidate department, month) that has a row, in month order, ask the repository whether that department is the paying department of that month for any term of the owner (a new repository function using `payingDepartmentSql`, e.g. `isPayingDepartmentOf(owner, departmentId, month, conn)`); the first yes throws `lockedError(month)`; a row that is not the person's paying department of its month does not refuse. The new repository functions this needs (this one and the roster one below) are added to `payrollPeriodRepository.js` in this task.
- Produces, **new**: `assertRangeOpenForDepartment(conn, departmentId, from, to)` (any row of that department in the range) and `assertRosterMonthOpen(conn, departmentId, month)` (refuses when `departmentId` has a row for `month`, or any department that pays a person with a roster entry in that department-month has one; ruling above; `month` is whatever `rosterService` passes today: read how it calls `assertRangeOpen` and accept the same value; one repository function with a single `FOR SHARE` read does it). `assertMonthOpen(conn, organizationId, date)` keeps meaning "any department of the organization": implement it with `findPeriodInRangeForShare(organizationId, month, month, conn)`, not with the department-keyed `findPeriodForShare`. `assertMonthOpenForEmployee(conn, employeeId, date)` is `assertRangeOpenForEmployee(conn, employeeId, date, date)`; if `organizationOnDate` becomes unused, say so in the report (do not delete it in this task).
- Unchanged: `assertMonthOpen(conn, organizationId, date)`, `assertRangeOpen(conn, organizationId, from, to)` (now meaning "any department of the organization"), `assertCampusRangeOpen`, `throughToday`, `lockedMessage`, `isMonthLockedError`.

- [ ] **Step 1: Write failing tests** (unit with `lock-conn`, and integration with Nursing, ICU, Housekeeping): `Rani moved on 12 Oct and ICU is Locked for October: her leave on 5 Oct is refused`; `Rani moved on 12 Oct and only Nursing is Locked for October: her leave on 5 Oct is allowed`; `Rani in Nursing for all of September with Nursing Locked for September: refused`; `a range over two months refuses naming the month that is locked`; `assertRangeOpen(organization) refuses while any department of the organization is Locked`; `assertRangeOpenForDepartment refuses only that department`; `a single-date assertMonthOpenForEmployee follows the paying department`; `assertMonthOpen(organizationId, date) refuses when any department of the organization is Locked`; `assertRosterMonthOpen allows Housekeeping while Nursing is Locked`; `assertRosterMonthOpen refuses when a person on the roster is paid by a Locked department`; `every read is FOR SHARE` (the existing `lock-conn` assertion); `the refusal carries payrollLocked, so a system job (leave credits) defers an employee whose paying department is Locked and still credits one whose department is open` (design 4.11).
- [ ] **Step 2: Run, expect FAIL.** **Step 3: Implement** in `payrollLockGuard.js`; update `lock-conn.js` so its fake answers the new reads. **Step 4: Run** `npx vitest run src/features/payroll/test/payroll-lock-guard.test.js` and the integration file -> PASS.

### Task 5: The callers in other modules

**Files:**
- Modify: `src/features/employee/services/employeeService.js` (`assertPayrollOpenForUpdate`, around lines 28-45), `src/features/employee/services/employmentService.js` (line ~130), `src/features/roster/services/rosterService.js` (lines ~144, ~199, ~254)
- Test: `src/features/payroll/test/payroll-guard-wiring.test.js`, `payroll-guard-wiring-employment.test.js` (update); `src/features/employee/test/employee-service.test.js` only if it mocks the guard

**Interfaces:**
- Consumes: Task 4 (`assertRangeOpenForDepartment`, `assertRosterMonthOpen`, existing per-employee forms).
- Produces: `assertPayrollOpenForUpdate(conn, id, { before, employee, data, orgChanged, deptChanged, newFrom })` (the helper is internal; `deptChanged` is new). Behaviour: a **department change** is checked from its date to today for the old paying department (`assertRangeOpenForEmployee`) and for the new one (`assertRangeOpenForDepartment(conn, data.<new department>, newFrom, throughToday(newFrom))`); the two `assertRangeOpen(conn, organizationId, ...)` calls and `employmentService` line ~130 now call `assertRangeOpenForDepartment` with the **target department**; the roster's three calls become `assertRosterMonthOpen(conn, department.id, month)`.

- [ ] **Step 1: Read the three files as they are now** (other sessions may have changed them); find the exact name of the department field the edit and the new-term input carry.
- [ ] **Step 2: Write failing wiring tests** (mock the guard as the existing wiring tests do), names: `a department change dated in a past month calls the guard for the old and for the new department`; `a hire into a department calls the guard for that department only`; `moving the joining date checks the term's department, not the whole organization`; `the roster calls assertRosterMonthOpen with the department id and the month`; add one integration case: `a hire into Housekeeping is allowed while Nursing is Locked, and refused while Housekeeping is Locked`.
- [ ] **Step 3: Run, expect FAIL.** **Step 4: Make the edits above and nothing else** in those files. **Step 5: Run** `npx vitest run src/features/payroll/test src/features/employee/test src/features/roster/test` -> PASS.

### Task 6: Pre-check by paying people

**Files:**
- Modify: `src/features/payroll/repositories/payrollPrecheckRepository.js`, `src/features/payroll/services/payrollPrecheckService.js`
- Test: `src/features/payroll/test/payroll-precheck-service.test.js` (update), `src/features/payroll/integration/payroll-precheck-repository.test.js` (update)

**Interfaces:**
- Consumes: Task 2 (`payingDepartmentSql`, `payingDepartmentParams`).
- Produces: every `count*` takes `departmentId` instead of `organizationId` and counts for the **paying people** of that department in the month (terms overlapping the month paid by it), by their `employment_id`: `countPendingRegularizations`, `countPendingOneHour`, `countPendingLeave` (a pending item on any day of the month, including days spent in another department), `countUnpublishedRoster` (people with an assignment overlapping the month in **any** department that has no PUBLISHED roster for the month), `countWithoutWageLines`, `countOtherLockedMonths(departmentId, month)`. `payrollPrecheckService.run(conn, { departmentId, month }) -> { blockers, warnings }` and `get(actor, { departmentId, month })`; the `OTHER_MONTH_LOCKED` label becomes "Another month of this department is still locked".

- [ ] **Step 1: Write failing tests**: `Rani's pending leave of 5 Oct (she was in Nursing) blocks ICU's pre-check, not Nursing's`; `an unpublished roster of Nursing for October blocks ICU because Rani is on it`; `another Locked month of the same department blocks, another department's does not`; `a department with no paying person has no blockers`.
- [ ] **Step 2: Run, expect FAIL.** **Step 3: Implement.** **Step 4: Run both files -> PASS.**

### Task 7: Run repository, calculation and job by department

**Files:**
- Modify: `src/features/payroll/repositories/payrollRunRepository.js`, `src/features/payroll/services/payrollCalcService.js`, `src/features/payroll/services/payrollRunJob.js`
- Test: `src/features/payroll/test/payroll-calc-service.test.js` (update), `src/features/payroll/integration/payroll-run-repository.test.js`, `payroll-run-job.test.js` (update)

**Interfaces:**
- Consumes: Tasks 2, 3.
- Produces: `listEmployeesForDepartment({ departmentId, month, afterEmployeeId?, limit? }, conn?)` and `countEmployeesForDepartment({ departmentId, month }, conn?)` (replace the `*ForOrg` pair; the term/employment window conditions stay as they are, the organization `EXISTS` becomes "paying department = ?"); `assignmentSpans` rows gain `departmentId`. `calculateEmployees({ employees, month, departmentId, organizationId, nowMs?, punchesReceivedBy? })` where `organizationId` is the paying department's organization; `buildLine({ employee, departmentId, organizationId, bounds, spans, dayRows, payLines, natures, unpaidLeaveCodes })`.
- Rule change in `buildLine` (design 4.3): the days that count are all days of the term window in **any** of the person's spans (not only this department's); VARIABLE earnings and deductions are always taken on this line; `assignmentId` is the last span's id. The job passes `{ departmentId: period.departmentId }` and its audit `newValues` carry `departmentId`.

- [ ] **Step 1: Write failing tests**: unit `Rani (Nursing to ICU on 12 Oct) in ICU's run: 31 days counted, monthly items taken once`; `a person in one department the whole month is unchanged from today`; integration `listEmployeesForDepartment: Rani is listed by ICU and not by Nursing`; `across all departments of an organization every employee term in the month is listed exactly once`; `the job writes one line per paying person and stores departmentId in its audit`.
- [ ] **Step 2: Run, expect FAIL.** **Step 3: Implement.** **Step 4: Run the three files -> PASS.**

### Task 8: Start, cancel and review by department; validation and actions

**Files:**
- Modify: `src/features/payroll/validations/payroll-validation.js`, `payrollPeriodService.js`, `payrollReviewService.js`, `src/features/payroll/actions/payroll-actions.js` (inputs only)
- Test: `src/features/payroll/test/payroll-period-service.test.js`, `payroll-review-service.test.js` (update), `src/features/payroll/integration/payroll-period-service.test.js` (update)

**Interfaces:**
- Produces: `startPeriodSchema = { departmentId, month }`, `cancelPeriodSchema = { departmentId, month, reason }`, `listLinesSchema` gains `departmentId` in place of `organizationId`. `payrollPeriodService.start(actor, { departmentId, month }) -> { periodId, blockers, warnings }` and `cancel(actor, { departmentId, month, reason })`: authorize `PAYROLL.RUN` with `scopeAllows(scope, { organizationId: department.organizationId, departmentId }, actor)` (ancestors come in Task 10); the department must belong to the actor's campus; events and audit carry `departmentId`; the "already exists" message says "department and month". `payrollReviewService.screenOptions(actor) -> { organizations, departments: [{ id, name, organizationId, depth }], months }` (departments in scope, depth-first); `getState(actor, { departmentId, month })` (same shape as today, `runs` for the department); `listLines`, `exclude`, `include` use the period's department.

- [ ] **Step 1: Write failing tests**: unit `start refuses a department outside the actor's scope and audits PERMISSION_DENIED`; `start and cancel write events carrying the department`; integration `two concurrent starts for the same department and month leave exactly one period; the loser gets the friendly conflict`; `Nursing and Housekeeping of one organization both lock the same month`; `a pending leave in Housekeeping blocks Housekeeping's start and not Nursing's`; `cancel of one department leaves the other's lock`.
- [ ] **Step 2: Run, expect FAIL.** **Step 3: Implement** (keep `withTransaction`, the lock-first insert and `FOR UPDATE` order as they are). **Step 4: Run the three files -> PASS.**

### Task 9: Screen: Department picker

**Files:**
- Modify: `src/features/payroll/pages/payroll-generation-page.js`, `src/features/payroll/components/payroll-month-picker.jsx`, and the panels that pass `organizationId` to the actions (`start-run-dialog.jsx`, `cancel-run-dialog.jsx`, `payroll-review-table.jsx`, `exclude-line-dialog.jsx`) -> `departmentId`
- Test: `src/features/payroll/test/payroll-month-picker.test.jsx` (new), `src/features/payroll/test/payroll-review-table.test.jsx` (update); e2e `e2e/payroll-by-department.spec.js` (new)

**Interfaces:**
- Consumes: Task 8 (`screenOptions().departments`, `getState`, `listLines`).
- Produces: the address `/hr/payroll?organizationId=&departmentId=&month=`; the picker lists the chosen organization's departments (depth-indented, searchable: use the existing `src/components/common/searchable-select.jsx`); with no department chosen the page says "Choose a department" and shows no run.

- [ ] **Step 1: Write failing tests**: `choosing an organization narrows the departments`; `choosing a department puts it in the address`; `with no department the page asks for one`; e2e `a run for Nursing locks only Nursing: Housekeeping stays Open` (seeds two departments; **written, not run**).
- [ ] **Step 2: Implement.** **Step 3: Run** `npx vitest run src/features/payroll` -> PASS; `npm run lint`; `NODE_ENV=production npm run build` -> both clean.

**Slice 1 done when:** units and integration for Tasks 1-9 pass, lint and build are clean, and one department can be run, reviewed and cancelled from the screen.

---

# Slice 2: scope by department and "Start all"

### Task 10: Department data scope with ancestors

**Files:**
- Create: `src/features/payroll/rules/department-scope.js`
- Modify: `payrollPeriodService.js` (`authorizeRun`), `payrollPrecheckService.js` (`get`), `payrollReviewService.js` (`authorizeAccess`, `mayRun`, `listLines`, `screenOptions`)
- Test: `src/features/payroll/test/department-scope.test.js`, plus the service tests

**Interfaces:**
- Consumes: `subtreeIds(ordered, rootId)` from `src/features/attendance/services/teamAttendanceCore.js` (`ordered` is the depth-first list of `{ id, depth, organizationId, ... }`; get that list the way Team attendance does, from its department-picker read, not with a new query).
- Produces: `departmentInScope(scope: { all, organizationIds, departmentIds }, department: { id, organizationId }, ordered): boolean` = `scope.all`, or `organizationIds` contains the department's organization, or any `scope.departmentIds` entry's subtree contains `department.id`. Lists in `screenOptions` are filtered by it.

- [ ] **Step 1: Write failing tests**: `a Nursing scope covers Nursing and its child ICU`; `a Nursing scope does not cover Housekeeping`; `an organization scope covers every department of it`; `an empty scope covers nothing`; service: `a Nursing-scoped actor cannot start, cancel, open or list Housekeeping's run and gets PERMISSION_DENIED audited`; `screenOptions shows only Nursing and its children`.
- [ ] **Step 2: Run, expect FAIL.** **Step 3: Implement** and replace the `scopeAllows` calls named above. **Step 4: Run -> PASS.**

### Task 11: Start all clean departments

**Files:**
- Modify: `src/features/payroll/services/payrollPeriodService.js`, `src/features/payroll/actions/payroll-actions.js`, `src/features/payroll/validations/payroll-validation.js`
- Test: `src/features/payroll/test/payroll-period-service.test.js`, `src/features/payroll/integration/payroll-period-service.test.js`

**Interfaces:**
- Consumes: Task 8 (`start`), Task 10 (`departmentInScope`).
- Produces: `startManySchema = { organizationId, departmentId?, includeChildren?, month }`; `payrollPeriodService.startMany(actor, input) -> { started: [{ departmentId, periodId }], blocked: [{ departmentId, blockers }], skipped: [{ departmentId, reason }] }`; `startManyAction(input)`. Targets: the departments in scope of the organization (or of `departmentId` and, when `includeChildren`, its subtree). A department with no paying person in the month is **skipped without a row**; each started department commits in **its own transaction**; a blocked one is listed and does not stop the rest.

- [ ] **Step 1: Write failing tests**: `with Housekeeping blocked, Nursing and Pharmacy are started and Housekeeping is listed with its blockers`; `a department with no employees is skipped and gets no row`; `a failure in one department does not undo the others` (inject a duplicate start); `only departments in the actor's scope are touched`; `includeChildren starts the department and its children, not its siblings`.
- [ ] **Step 2: Run, expect FAIL.** **Step 3: Implement** by calling the single-department start per target. **Step 4: Run -> PASS.**

**Slice 2 done when:** Tasks 10-11 pass; a Nursing-scoped officer can run Nursing and its children only.

---

# Slice 3: the department list

### Task 12: Department list read service

**Files:**
- Modify: `src/features/payroll/services/payrollReviewService.js`, `src/features/payroll/repositories/payrollPeriodRepository.js` (or a new `payrollDepartmentListRepository.js`)
- Test: `src/features/payroll/test/payroll-review-service.test.js`, `src/features/payroll/integration/payroll-department-list.test.js`

**Interfaces:**
- Consumes: Tasks 2, 6, 10.
- Produces: `payrollReviewService.listDepartments(actor, { organizationId, month, q?, status?, page?, pageSize? }) -> { rows: [{ departmentId, name, depth, employees, status, blockerCount, jobState, progress: { done, total }, net? }], total, page, pageSize }` where `status` is `OPEN | BLOCKED | RUNNING | READY | FINALISED`; page size at most 50; `q` searches the department name; departments outside the actor's scope never appear; `net` (the run total) is present only with `PAYROLL.VIEW`, sensitive access and the `SENSITIVE_READ` audit row, as `listLines` does today. **No N+1:** employees and blocker counts come from a handful of grouped queries over the page's departments.

- [ ] **Step 1: Write failing tests**: `rows carry status per department for the month`; `a department with a pending leave of one of its paying people is BLOCKED with the count`; `q and status narrow the list and the pager counts the filtered total`; `out-of-scope departments are absent`; `net is absent without PAYROLL.VIEW`; `the query count does not grow with the number of departments` (count executed statements for 5 and for 50 departments).
- [ ] **Step 2: Run, expect FAIL.** **Step 3: Implement.** **Step 4: Run -> PASS.**

### Task 13: The department list on the screen and the Department column

**Files:**
- Create: `src/features/payroll/components/payroll-department-table.jsx`
- Modify: `payroll-generation-page.js`, `payroll-month-picker.jsx`, the past-runs list component
- Test: `src/features/payroll/test/payroll-department-table.test.jsx`; e2e `e2e/payroll-by-department.spec.js` (extend)

**Interfaces:**
- Consumes: Tasks 11, 12.
- Produces: under the Organization and Month pickers a paged, searchable table with a status filter (shadcn `Table`, `Tabs`/`Badge`, the project's table and pager pattern), one row per department with status, employees, a **Start run** button (blocked rows show the count and link to the pre-check), and **Open** to the review; above it **Start all clean departments** and the **Include child departments** switch (the result dialog lists started, blocked and skipped); the past-runs list gains a Department column. Emp No only; no amount for a user without `PAYROLL.VIEW`.

- [ ] **Step 1: Write failing tests**: `shows one row per department with its status`; `Start all calls startManyAction with the organization and the month and shows started, blocked and skipped`; `a blocked row shows its count`; `the status filter and the search put their values in the address`; e2e `Start all clean departments locks the clean ones and lists the blocked one` (written, not run).
- [ ] **Step 2: Implement.** **Step 3: Run** `npx vitest run src/features/payroll`; `npm run lint`; `NODE_ENV=production npm run build` -> clean.

### Task 14: Records

- [ ] Update `Version.MD` (`[Unreleased]`: Payroll by department, plain language), tick the checklist in `doc/plan/phase-1-platform-foundation.md`, set the design's status to BUILT, adjust `doc/plan/design-hr-payroll-generation.md` section 3 and 8 pointers, and the memory note. **Do not apply `0085` without the owner's approval.**

---

## Execution

Recommended: **inline** (`superpowers:executing-plans`), in place, not a worktree. The tasks share interfaces (the paying-department rule feeds the guard, the pre-check, the run and the list) and work in other sessions' untracked files, which a worktree would not contain. One fresh whole-branch review at the end, on the most capable model, with the Review Focus above.
