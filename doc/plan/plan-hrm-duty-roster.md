# Duty Roster (slice 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans (the repo's `executing-plans-lite` fits) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> **Repo rules override the skill defaults (CLAUDE.md):** the user commits manually — **no `git add` / `git commit` steps**; **write every test, run none** (`npm test`, `test:integration`, `test:e2e` only when the user approves); never open a browser or Playwright; **show migration `0074` to the user before it is applied and never run `db:migrate` yourself**. "Verify" steps in this plan therefore mean `npm run lint` / `npm run build` only (both allowed and required before finishing).

**Goal:** Under HRM → Attendance, let a department's roster editors pick a month or a date range and plan each employee's duty code per day in a table (Emp No + name down the left, days across), with a per-cell dropdown of the department's approved duty codes, **Copy from previous month**, save as a draft, and **publish by the department head**.

**Architecture:** "Duty code" = the existing `shifts.code`; the dropdown source is the existing approved matrix `department_shifts`. Three new tables (`roster_periods` per department-month, `roster_entries` one row per employment / date / slot, append-only `roster_entry_history`). New feature `src/features/roster/` (repository → services → server actions → server-rendered page + client grid). Rights are department-scoped roles (`ROSTER_HEAD`, `ROSTER_INCHARGE`) through the existing `user_role_assignments` scopes; no delegation in this slice.

**Tech Stack:** Next.js 16 App Router (JS), MySQL 8 via `mysql2/promise` (repositories), zod, shadcn/ui (Table, Select, Tabs, Badge, Dialog, Tooltip, Input), Vitest (unit / component / integration on `chams_test`), Playwright (written, not run).

**Spec:** `doc/plan/design-hrm-shift-roster.md` (owner decisions RD1-RD8 and 2026-11-22 answers; read it first). This plan builds a **cut** of its slices R1 + the copy tool of R2. The cut and every deviation are listed under "Scope of this slice". The design's note about the removed approval engine does not matter here: RD6 says the head's publish is final, no approval.

## Scope of this slice (owner choice 2026-11-25: "your recommendation, with draft and publish")

**In:** migration + rights + two roles; grid for one department with month **or** from-to range (max 31 days, so at most two months); per-cell dropdown; Save (draft); **Publish by head** (`HR.ROSTER.PUBLISH`); computed **lock**; append-only history after publish; Copy from previous month; holiday markers; HRM sidebar item.

**Out (later slices, no schema blocker):** delegations (`roster_delegations`), HR correction after the lock (`HR.ROSTER.CORRECT`, reasons), double shifts in the UI (`slot_no` exists, only slot 1 is written), pattern fill / copy week / clear, optional policy rules and the hours warning, soft publish deadline, HR overview, "my roster", read API for leave and attendance (`rosterReadService`), notifications, legacy import. Slice 2 adds the read API **before** leave L3 needs it.

**My calls (each listed in Task 9 for `open-questions.md`):**
1. *Copy previous month* aligns **by weekday in 4-week steps**: target date `d` takes the entry of `d − 28·k` days, `k` the smallest of 1, 2 that lands in the previous month. It fills **empty cells only**, never overwrites, and writes directly after a confirm dialog that shows the counts (a dry run). (The design says "28 / 35 days back"; 35 does not always land in the previous month, 28·k always does.)
2. A department with child departments shows **only staff assigned directly to it** (RD2); the page says so. No special picker handling for parents in this slice.
3. Publishing an empty period is refused ("Nothing to publish"). There is no un-publish.
4. Roster rights come **only** from the roles' scopes; `departments.head_user_id` gives nothing (RD1).
5. `roster_entries.employee_id` is the term live on the date and `organization_id` the term's organization, as in the design; `batch_id` is `CHAR(36)` (`crypto.randomUUID()`).

## Global Constraints

- CLAUDE.md rules 1-17: Server Action → service → repository; **one `withTransaction()` per write with `auditService.record(..., conn)` inside it**; append-only history (rule 7); timestamps UTC `DATETIME(3)`, dates `DATE` travelling as `'YYYY-MM-DD'` text; lists paginated and date-bounded (rule 16); no offline writes (unsaved edits live in page state only).
- Scope in SQL via `scopeSql` / `scopeAllows` (`src/lib/auth/scope.js`); a DEPARTMENT scope covers **exactly** the listed department ids, never their children. Ordinary `hasPermission` means campus-wide only, so roster checks use `resolveScope`.
- Employees are shown by **Emp No** (`employees.employee_no`) only; never select, show or search `employments.emp_id`.
- Strict shadcn; `Field` / `FieldLabel` / `FieldError` for form fields; theme tokens only (no hex); light + dark; usable at mobile width — the grid scrolls horizontally **inside its card**, never the page. Navigation only in `src/constants/nav.js`. **No new npm package.**
- The lock is **computed**, never stored: month M locks on `hr.attendance_lock_day` (default `1`) of month M+1 at `hr.attendance_lock_time` (default `18:00`), **Asia/Kolkata (UTC+05:30, no DST)**. A lock day past the month's length means its last day.
- Grid page: 50 employees per page max (`PAGE_SIZE` in `src/lib/pagination.js`), one save ≤ **2,000** changed cells, copy ≤ **20,000** cells, range ≤ **31 days**.
- Errors: `errors.forbidden / validation / conflict / notFound` from `src/lib/errors.js`. Audit rows carry counts and ids only — no secrets, no sensitive values.
- Tests are written with each task and not run; each task lists its test file(s).

## Review Focus

1. **Transfer mid-month:** an employee moved from department A to B on the 16th appears in both grids; cells outside the assignment in that department are greyed, and a save for such a date is refused — tested in Task 5 (service) and Task 7 (cell component).
2. **Two editors at once (incharge and head):** a save or publish with a stale token is a `conflict`, never an overwrite — tested in Task 5 (integration).
3. **Copy edge cases:** target day 29-31 (4-week step lands two steps back), February source, a source shift since deactivated / removed from the matrix, an employee who joined this month — skipped and counted, never written, existing cells never overwritten — tested in Task 2 (rule) and Task 6 (service).
4. **Range across months (incl. Dec → Jan):** one save touching a locked month and an open month writes **nothing** (one transaction, whole save refused) — tested in Task 5.
5. **Lock instant:** lock day 31 in a 30-day month, a save at 17:59 vs 18:01 IST on the lock day, and IST-midnight vs UTC dates — tested in Task 2.

## File Structure

New feature `src/features/roster/`:

| File | Responsibility |
| --- | --- |
| `constants/roster-constants.js` | `RANGE_MAX_DAYS = 31`, `SAVE_MAX_CELLS = 2000`, `COPY_MAX_CELLS = 20000`, period statuses, entry sources, history kinds, copy skip-reason codes + labels |
| `rules/calendar.js` | pure date helpers: `monthOf`, `monthStart`, `monthEnd`, `monthsTouched`, `datesBetween`, `weekdayOf`, `previousMonthStart` |
| `rules/lock.js` | pure: `lockInstant(periodMonth, settings)`, `isLocked(periodMonth, now, settings)` |
| `rules/copy.js` | pure: `copySourceDate(targetIso)`, `planCopy(input)` |
| `repositories/rosterRepository.js` | SQL for periods, entries, history, department people, matrix, holidays |
| `services/rosterAccess.js` | `requireRosterRight(actor, code, departmentId)` and `rosterScopeFor(actor, code)` |
| `services/rosterQueryService.js` | `listDepartments`, `getGrid` (read only, rights + scope) |
| `services/rosterService.js` | the only writer: `save`, `publish`, `copyPreviousMonth` |
| `validations/roster-validation.js` | zod: `gridQuerySchema`, `saveSchema`, `publishSchema`, `copySchema` |
| `actions/roster-actions.js` | `saveRosterAction`, `publishRosterAction`, `copyPreviousMonthAction` |
| `pages/roster-page.js` | server page: parse URL, call query service, render toolbar + grid |
| `components/roster-toolbar.jsx`, `roster-grid.jsx`, `roster-cell.jsx`, `roster-period-bar.jsx`, `publish-dialog.jsx`, `copy-month-dialog.jsx` | UI |
| `test/`, `integration/` | per task |

Other files: `database/migrations/0074_create_duty_roster.sql` (new), `src/app/(portal)/(hr)/hr/roster/page.js` + `loading.js` (new), `src/constants/permission-catalogue.js`, `src/constants/nav.js`, `src/constants/test/permission-catalogue.test.js`, `src/constants/test/hr-roster-menu.test.js` (new), `e2e/duty-roster.spec.js` (new), `Version.MD`, `doc/plan/phase-1-platform-foundation.md`, `doc/plan/open-questions.md`, `doc/plan/design-hrm-shift-roster.md` (status note).

Reuse, do not copy: `addDays`, `compareIso` from `@/features/leave-balance/rules/dates`; `parsePage` / `parsePageSize` / `pageInfo` from `@/lib/pagination`; `runAction` from `@/lib/auth/run-action`; `withTransaction` from `@/lib/db/transaction`; `auditService.record` from `@/services/auditService`; the term + current-assignment join shape of `listEmploymentsForRun` in `src/features/leave-balance/repositories/leaveCreditRepository.js` (but the roster needs the assignment **effective on a date**, not only the current one); `appSettingsRepository.getSetting` for the two lock keys (stored as text `'1'`, `'18:00'`; fall back to those defaults when missing or malformed, as `hrPolicyService` does).

---

### Task 1: Migration 0074, rights, roles, catalogue, menu

**Files:**
- Create: `database/migrations/0074_create_duty_roster.sql`
- Modify: `src/constants/permission-catalogue.js` (four codes after `HR.LEAVE.ADJUST`; `{code: "HR.ROSTER", label: "Duty roster"}` after `HR.LEAVE` in the group list near line 237), `src/constants/nav.js` (new HRM group), `src/constants/test/permission-catalogue.test.js`
- Create: `src/constants/test/hr-roster-menu.test.js`, `src/features/roster/integration/roster-schema.test.js`

**Interfaces:**
- Produces: tables `roster_periods`, `roster_entries`, `roster_entry_history`; permission codes `HR.ROSTER.ACCESS | VIEW | EDIT | PUBLISH`; roles `ROSTER_HEAD`, `ROSTER_INCHARGE`; nav item `/hr/roster`.

- [ ] **Step 1: Write the schema test** (`roster-schema.test.js`, integration, style of `leave-balance-schema.test.js`): the three tables exist; `roster_periods` unique on `(department_id, period_month)`; `roster_entries` unique on `(employment_id, roster_date, slot_no)` (a duplicate insert throws `ER_DUP_ENTRY`) and `slot_no` outside 1-9 is rejected; `roster_entry_history` has no `updated_at` column; the four permissions exist; `SUPER_ADMIN` and `ADMIN` hold all four, `ROSTER_HEAD` holds ACCESS/VIEW/EDIT/PUBLISH, `ROSTER_INCHARGE` and `HR_MANAGER` hold ACCESS/VIEW/EDIT and **not** PUBLISH.
- [ ] **Step 2: Write the migration** in the house style (header comment: what / why / tables, like `0073`). Columns exactly as in the design's "Data" section, minus what this slice leaves out:
  - `roster_periods`: `id, campus_id, department_id, period_month DATE` (always the 1st; `CHECK (DAYOFMONTH(period_month) = 1)`), `status ENUM('DRAFT','PUBLISHED') NOT NULL DEFAULT 'DRAFT'`, `published_at DATETIME(3) NULL, published_by NULL, first_published_at NULL, entry_count INT UNSIGNED NOT NULL DEFAULT 0, created_at, created_by, updated_at (ON UPDATE — this is the optimistic token), updated_by`; `UNIQUE (department_id, period_month)`; `INDEX (campus_id, period_month, status)`; FKs to `campuses`, `departments`, `users` for the `*_by` columns the repo's other tables FK.
  - `roster_entries`: `id, campus_id, period_id, employment_id, employee_id, department_id, organization_id, roster_date DATE, slot_no TINYINT UNSIGNED NOT NULL DEFAULT 1, shift_id, source ENUM('MANUAL','COPY') NOT NULL DEFAULT 'MANUAL', created_at, created_by, updated_at, updated_by`; `UNIQUE (employment_id, roster_date, slot_no)`; `CHECK (slot_no BETWEEN 1 AND 9)`; `INDEX (department_id, roster_date)`; `INDEX (period_id)`; FKs to periods, employments, employees, departments, organizations, shifts.
  - `roster_entry_history` (append-only, no `updated_at`): `id, campus_id, employment_id, roster_date, slot_no, department_id, period_id, change_kind ENUM('PUBLISHED','CHANGED','ADDED','CLEARED'), old_shift_id NULL, new_shift_id NULL, batch_id CHAR(36), created_at, created_by`; `INDEX (employment_id, roster_date)`; `INDEX (period_id, created_at)`.
  - Permissions (`INSERT IGNORE`): `HR.ROSTER.ACCESS` "Open the Duty roster menu", `.VIEW` "View duty rosters in your data scope", `.EDIT` "Plan and change duty codes in your data scope (draft, and before the month locks)", `.PUBLISH` "Publish a department's monthly roster". Roles (`INSERT IGNORE`, `is_system 0`): `ROSTER_HEAD` "Roster head" (department head: edits and publishes), `ROSTER_INCHARGE` "Roster incharge" (edits, cannot publish). `role_permissions` as in Step 1; the roles' scope comes from the assignment (DEPARTMENT scope on the Users screen), not from the migration.
  - **Show the migration to the user; do not run it.**
- [ ] **Step 3: Catalogue + nav.** Add the four codes and the group label. In `nav.js` add an HRM group `{label: "Attendance", icon: CalendarCheck (or any lucide icon already imported/available), items: [{title: "Duty roster", url: "/hr/roster", icon: ..., access: "HR.ROSTER.ACCESS"}]}` after the "Leave" group; leave the `soon` placeholders as they are. Extend `permission-catalogue.test.js` with the four codes and the group.
- [ ] **Step 4: Write `hr-roster-menu.test.js`** like `hr-leave-menu.test.js`: the "Attendance" group has exactly `["Duty roster", "/hr/roster", "HR.ROSTER.ACCESS"]`, the item has an icon, the code is in `PERMISSIONS`, the URL starts with an HRM prefix.
- [ ] **Step 5: Verify:** `npm run lint`.

---

### Task 2: Pure rules — calendar, lock, copy

**Files:**
- Create: `src/features/roster/constants/roster-constants.js`, `src/features/roster/rules/calendar.js`, `rules/lock.js`, `rules/copy.js`
- Test: `src/features/roster/test/calendar.test.js`, `lock.test.js`, `copy.test.js`

**Interfaces (all pure, ISO dates `'YYYY-MM-DD'`, no imports except `addDays` / `compareIso` from leave-balance `rules/dates`):**
- `monthOf(iso) -> 'YYYY-MM-01'`; `monthEnd(monthIso) -> 'YYYY-MM-DD'` (last day); `previousMonthStart(monthIso) -> 'YYYY-MM-01'`; `monthsTouched(from, to) -> ['YYYY-MM-01', ...]` ascending; `datesBetween(from, to) -> string[]` inclusive; `weekdayOf(iso) -> 0..6` (0 = Sunday).
- `lockInstant(periodMonth, { lockDay, lockTime }) -> Date` (UTC instant of lock day of the **next** month at `lockTime` Asia/Kolkata, `lockDay` clamped to that month's length); `isLocked(periodMonth, now: Date, settings) -> boolean` (`now >= lockInstant`).
- `copySourceDate(targetIso) -> 'YYYY-MM-DD'`: the date `targetIso − 28·k` days, `k ∈ {1, 2}` the smallest that falls in `previousMonthStart(monthOf(targetIso))`'s month.
- `planCopy({ targetMonth, employees, sourceEntries, targetCells, allowedShiftIds, assignmentOn }) -> { cells: [{employmentId, date, shiftId}], skipped: { alreadyFilled, notInDepartment, shiftNotAllowed, noSource } }` where `employees` is the department's people for the month, `sourceEntries` a Map/array of `{employmentId, date, shiftId}` of the previous month (slot 1), `targetCells` the existing target entries, `allowedShiftIds` a Set of active shifts in the matrix, and `assignmentOn(employmentId, date) -> boolean` says whether the employee is live **and** assigned to this department on that date. Only dates of `targetMonth` are produced. A target date whose source cell is empty counts under `noSource`.

- [ ] **Step 1: Write the tests** with these exact cases:
  - `copySourceDate`: `2027-03-01 → 2027-02-01`; `2027-03-28 → 2027-02-28`; `2027-03-29 → 2027-02-01` (two steps, since `2027-03-01` is the same month); `2027-03-31 → 2027-02-03`; `2027-02-01 → 2027-01-04`; `2027-01-31 → 2026-12-06`... compute each by hand in the test comment; every result has the **same weekday** as the target and lies in the previous month (property test over all days of 2027 and 2028, incl. leap February).
  - `lockInstant` with lock day 1 / `18:00`: April 2027 → `2027-05-01T12:30:00Z`; lock day 31 for a 30-day next month clamps to the 30th; December rolls into the next year; `isLocked` is false at `2027-05-01T12:29:59Z` and true at `12:30:00Z`; a value at `2027-04-30T18:29Z` (= 23:59 IST on 30 Apr) is not locked.
  - `monthsTouched('2027-12-20','2028-01-10') = ['2027-12-01','2028-01-01']`; `datesBetween` is inclusive and rejects `to < from` by returning `[]`.
  - `planCopy`: fills only empty targets; counts `alreadyFilled`, `notInDepartment` (assignmentOn false), `shiftNotAllowed` (shift not in the set), `noSource`; never emits a date outside `targetMonth`; an employee with no entries in the source month produces nothing and no error.
- [ ] **Step 2: Run** — not run (repo rule); confirm the test files import only the modules above.
- [ ] **Step 3: Implement** the constants and the three rule files to the signatures above. Settings parse: `lockDay` integer 1-31, `lockTime` `HH:MM`; the service passes already-parsed values, the rules do not read the database.
- [ ] **Step 4: Verify:** `npm run lint`.

---

### Task 3: Repository

**Files:**
- Create: `src/features/roster/repositories/rosterRepository.js`
- Test: `src/features/roster/integration/roster-repository.test.js`

**Interfaces (all take `conn = db` last, `import "server-only"`, SQL only, dates normalised to `'YYYY-MM-DD'` with `DATE_FORMAT`, ids to numbers, flags to booleans, never select `emp_id`):**
- `getDepartment(campusId, departmentId) -> {id, organizationId, name, parentDepartmentId, hasChildren, status} | null`
- `listDepartments(campusId, { scope, user }) -> [{id, organizationId, organizationName, name, hasChildren}]` — active departments, `scopeSql(scope, {organization: "d.organization_id", department: "d.id"}, user)`, ordered by organization name then name, `LIMIT 1000`.
- `listApprovedShifts(departmentId, conn) -> [{id, code, name, kind, startTime, endTime, isActive}]` — `department_shifts` ⋈ `shifts`, **active only**, ordered by `kind`, `code`.
- `listHolidays(campusId, organizationId, from, to) -> [{date, name}]` — active holidays in range that either have no `holiday_organizations` rows or one for `organizationId`.
- `listPeople(departmentId, from, to, { search, limit, offset }) -> { rows: [{employmentId, empNo, fullName}], total }` — employments having **any** assignment in this department overlapping `[from, to]` (`employment_assignments` ⋈ `employees` term ⋈ `employments` ⋈ `persons`; employment live for part of the range: `started_on <= to AND (ended_on IS NULL OR ended_on >= from)`), search by Emp No or name, ordered by Emp No (numeric order, as the leave lists do), paged.
- `listPeopleAll(departmentId, from, to, limit) -> same rows, no paging` (for copy; `limit` ≤ 5000).
- `listAssignmentWindows(departmentId, employmentIds, from, to) -> [{employmentId, employeeId, organizationId, from, to}]` — one row per assignment overlap clipped to `[from, to]`, intersected with the employment's live dates; `to` null-safe. This is what "assigned to this department on date d" is computed from, in memory.
- `listEntries(departmentId, employmentIds, from, to) -> [{employmentId, date, slotNo, shiftId, code}]` (slot 1 only needed now but return all).
- `listEntriesForCopy(departmentId, from, to) -> same shape` for a whole department-month.
- `getPeriod(departmentId, monthIso, conn) -> {id, status, updatedAt (ISO), entryCount, publishedAt} | null`; `listPeriods(departmentId, months)`; `getPeriodForUpdate(departmentId, monthIso, conn)`; `ensurePeriod({campusId, departmentId, monthIso, userId}, conn) -> id` (`INSERT ... ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)`).
- `upsertEntries(rows: [{campusId, periodId, employmentId, employeeId, departmentId, organizationId, date, slotNo, shiftId, source}], userId, conn)` (chunks of 500, `ON DUPLICATE KEY UPDATE shift_id, source, updated_by`), `deleteEntries(cells: [{employmentId, date, slotNo}], conn)` (chunks), `getEntriesForCells(cells, conn)` (old values for history), `refreshEntryCount(periodId, userId, conn) -> count` (recount + touches `updated_at`).
- `insertHistory(rows, conn)`; `insertPublishedBaseline(periodId, batchId, userId, conn) -> count` (`INSERT ... SELECT` from `roster_entries`, kind `PUBLISHED`); `markPublished(periodId, userId, conn)`.

- [ ] **Step 1: Write the integration test** (`chams_test`, helpers `campusId, one, unique` from `test-support/integration-db.js`, `nextEmployeeNo` from `test-support/employees.js`; fixture style of `leave-ledger-repository.test.js`): one department with two employees, one of whom transfers to another department on the 16th. Assert: `listPeople` for the first department returns both for 1-31, only the transferee for 1-15 in the old and 16-31 in the new; `listAssignmentWindows` clips correctly; `listApprovedShifts` excludes an inactive shift and a shift outside the matrix; `ensurePeriod` is idempotent; `upsertEntries` twice with a different shift leaves one row; `insertPublishedBaseline` writes one `PUBLISHED` row per entry; `listHolidays` respects `holiday_organizations`; the result of `listPeople` never contains an `empId`.
- [ ] **Step 2: Implement** the repository to those signatures.
- [ ] **Step 3: Verify:** `npm run lint`.

---

### Task 4: Access, validation, query service

**Files:**
- Create: `src/features/roster/services/rosterAccess.js`, `services/rosterQueryService.js`, `validations/roster-validation.js`
- Test: `src/features/roster/test/roster-access.test.js`, `roster-query-service.test.js`, `roster-validation.test.js`

**Interfaces:**
- `rosterScopeFor(actor, code) -> scope` = `resolveScope(actor, code)`; throws `errors.forbidden()` (via `requireScope`) when the actor has no scope for it.
- `requireRosterRight(actor, code, departmentId) -> department` — loads the department with `rosterRepository.getDepartment` for **the actor's campus** (`notFound` otherwise, same message for "not yours" and "missing"), then `scopeAllows(scope, {organizationId, departmentId}, actor)`, else `errors.forbidden()`. Never reads `head_user_id`.
- `gridQuerySchema` (zod): `{departmentId: int ≥ 1, mode: 'month'|'range', month?: 'YYYY-MM', from?: iso, to?: iso, page: int ≥ 1 default 1, size?: int, q: string ≤ 60 default ''}`; month mode resolves to `from = first`, `to = last`; range mode requires `from <= to` and `to − from + 1 <= RANGE_MAX_DAYS` else `errors.validation` "Choose at most 31 days."
- `rosterQueryService.listDepartments(actor) -> [{id, name, organizationId, organizationName, hasChildren}]` (needs `HR.ROSTER.VIEW` scope).
- `rosterQueryService.getGrid(actor, query) -> { department: {id, name, organizationName, hasChildren}, from, to, days: [{date, weekday, holiday: string | null}], shifts: [{id, code, name, kind}], periods: [{month, status: 'NONE'|'DRAFT'|'PUBLISHED', token: string | null, isLocked, lockAt (ISO), canEdit, canPublish}], rows: [{employmentId, empNo, fullName, cells: {[date]: {shiftId, code} }, assigned: {[date]: boolean}}], page: {page, pageSize, total} }`. `canEdit` = right `HR.ROSTER.EDIT` in the department **and** not locked; `canPublish` = right `HR.ROSTER.PUBLISH` in the department, not locked, status not PUBLISHED. `token` is the period's `updatedAt` ISO string (null when no period yet). `assigned[date]` is false outside the employee's assignment window in this department.

- [ ] **Step 1: Write tests** (service tests mock the repository the way `leave-ledger-service.test.js` does): `requireRosterRight` — role scoped to department 5 may act on 5, is forbidden on 6, **forbidden on a child of 5**, a campus-wide holder may act anywhere, a user whose only link is `head_user_id` is forbidden (the department row has `head_user_id = actor.id` in the mock); `getGrid` — 31 days for a month, 14 for a range, `RangeError`-free for Dec → Jan, `canPublish` false for an incharge and after the lock, rows carry no `empId`, a department with children still returns only what the repository returned; validation — `size` cap, 32-day range refused, `from > to` refused, bad month text refused.
- [ ] **Step 2: Implement** the three files. Lock settings come from `appSettingsRepository.getSetting('hr.attendance_lock_day' / 'hr.attendance_lock_time')` parsed with defaults `1` / `18:00`; `now` is injectable (`getGrid(actor, query, { now = new Date() } = {})`) for tests.
- [ ] **Step 3: Verify:** `npm run lint`.

---

### Task 5: Save (draft and after publish) — `rosterService.save`

**Files:**
- Create: `src/features/roster/services/rosterService.js`
- Modify: `validations/roster-validation.js` (add `saveSchema`)
- Test: `src/features/roster/test/roster-service-save.test.js`, `src/features/roster/integration/roster-service.test.js`

**Interfaces:**
- `saveSchema`: `{departmentId: int, changes: [{employmentId: int, date: iso, shiftId: int | null}] (1..SAVE_MAX_CELLS, no duplicate employmentId+date), tokens: Record<'YYYY-MM-01', string | null>}`.
- `rosterService.save(actor, data) -> { saved: number, cleared: number, periods: [{month, token}] }` — returns the **new** token per touched month.

Behaviour, in order, inside one `withTransaction` (audit in it):
1. `requireRosterRight(actor, 'HR.ROSTER.EDIT', departmentId)`.
2. Months touched = `monthsTouched` over the changes; a change in a month with no entry in `tokens` is `validation`.
3. For each month ascending: `ensurePeriod`, `getPeriodForUpdate`, compare the token with the period's `updatedAt` (null token ⇒ the period must have been just created by this call or have `entryCount = 0 and status DRAFT` — otherwise `errors.conflict("The roster was changed by someone else. Reload and try again.")`). If `isLocked(month, now, settings)` ⇒ `errors.forbidden("This month is locked for attendance. Ask HR to correct it.")` and **nothing is written** (the throw rolls the transaction back).
4. Every change with a `shiftId`: the shift is in `listApprovedShifts(department)` (active + matrix) else `validation`; the employment is assigned to this department on that date (from `listAssignmentWindows` over all touched employments) else `validation` "<Emp No> is not in this department on <date>"; fill `employeeId`, `organizationId` from that window. A `null` `shiftId` deletes the slot-1 entry if there is one.
5. Write with `upsertEntries` / `deleteEntries` (source `MANUAL`). For a period with status `PUBLISHED`, first read old values (`getEntriesForCells`) and write one `roster_entry_history` row per changed cell: `ADDED` (no old), `CHANGED` (different shift), `CLEARED` (deleted); same `batch_id` for the whole save. A `DRAFT` period writes **no** history. A change equal to the existing value is skipped silently.
6. `refreshEntryCount` per period; one audit row `ROSTER_SAVED` (`entityType: "roster_periods"`, summary with department id, months, counts, `batchId`) — no per-cell values.

- [ ] **Step 1: Write unit tests** (mocked repository): each numbered rule above, including: stale token ⇒ conflict and **no repository write called**; a locked month in a two-month save ⇒ forbidden and no write for the open month either; wrong department / shift outside matrix / inactive shift / date outside assignment ⇒ validation; published period ⇒ history rows with the right kinds, draft ⇒ none; unchanged cell ⇒ no write; more than 2,000 cells ⇒ schema error; an actor with only `HR.ROSTER.VIEW` ⇒ forbidden.
- [ ] **Step 2: Write integration tests** (`chams_test`): two saves with the same token ⇒ the second is `conflict`; save → publish baseline untouched; save Dec 20 → Jan 10 (two periods) in one call; a transferred employee's date after the transfer is refused in the old department and accepted in the new one; a user with no roster role is refused although `departments.head_user_id` is theirs.
- [ ] **Step 3: Implement** `saveSchema` and `rosterService.save` (export the service as `export const rosterService = { save, publish, copyPreviousMonth }` — `publish` and `copyPreviousMonth` arrive in Task 6).
- [ ] **Step 4: Verify:** `npm run lint`.

---

### Task 6: Publish and Copy previous month

**Files:**
- Modify: `src/features/roster/services/rosterService.js`, `validations/roster-validation.js` (`publishSchema`, `copySchema`)
- Test: `src/features/roster/test/roster-service-publish.test.js`, `roster-service-copy.test.js`; extend `integration/roster-service.test.js`

**Interfaces:**
- `publishSchema = {departmentId: int, month: 'YYYY-MM-01', token: string}`; `rosterService.publish(actor, data) -> { month, status: 'PUBLISHED', entryCount, token }`.
- `copySchema = {departmentId: int, month: 'YYYY-MM-01', dryRun: boolean}`; `rosterService.copyPreviousMonth(actor, data) -> { sourceMonth, filled: number, skipped: {alreadyFilled, notInDepartment, shiftNotAllowed, noSource}, token | null }` (`token` only when written).

Behaviour:
- **publish:** needs `HR.ROSTER.PUBLISH` in the department (the head's role; the incharge is refused) → lock the period row → token match else `conflict` → not locked (`forbidden`, same message as save) → status must be `DRAFT` else `conflict("Already published.")` → `entryCount > 0` else `validation("Nothing to publish.")` → `insertPublishedBaseline` (one `PUBLISHED` history row per entry, new `batch_id`) → `markPublished` (sets `status`, `published_at/by`, `first_published_at` if null) → audit `ROSTER_PUBLISHED` with entry count. One transaction.
- **copyPreviousMonth:** needs `HR.ROSTER.EDIT`; target month not locked; source month = `previousMonthStart(month)`; read `listPeopleAll`, `listEntriesForCopy` (source month, **draft or published**), existing target entries, approved shifts, assignment windows for the target month; run `planCopy`; `dryRun` returns the counts without writing (and without creating a period). Otherwise one transaction: `ensurePeriod`, lock it, `upsertEntries` with source `COPY` (history rows when the target period is PUBLISHED, as in save), `refreshEntryCount`, audit `ROSTER_COPIED` (department, source and target month, filled count, skipped counts). More than `COPY_MAX_CELLS` cells to write ⇒ `validation("Too many cells to copy at once.")`.

- [ ] **Step 1: Write unit tests:** publish — incharge refused, head allowed, empty period ⇒ "Nothing to publish.", stale token ⇒ conflict, locked ⇒ forbidden, double publish ⇒ conflict, baseline history count equals entries; copy — dry run writes nothing and creates no period; existing cells are untouched; counts per skip reason; deactivated source shift ⇒ `shiftNotAllowed`; target day 29-31 uses the two-step source; copying into a PUBLISHED unlocked month writes `ADDED` history; locked target ⇒ forbidden; the source being empty ⇒ `filled 0`, no error.
- [ ] **Step 2: Integration:** publish then edit a past day ⇒ one `CHANGED` history row and the period stays `PUBLISHED`; copy twice ⇒ second run fills 0 (`alreadyFilled` = the first run's count).
- [ ] **Step 3: Implement** both service methods and the two schemas.
- [ ] **Step 4: Verify:** `npm run lint`.

---

### Task 7: Server actions, route and page shell

**Files:**
- Create: `src/features/roster/actions/roster-actions.js`, `pages/roster-page.js`, `src/app/(portal)/(hr)/hr/roster/page.js` (`export { default, metadata } from "@/features/roster/pages/roster-page";`), `src/app/(portal)/(hr)/hr/roster/loading.js` (copy the leave pages' `loading.js` pattern)
- Test: `src/features/roster/test/roster-actions.test.js`

**Interfaces:**
- Actions (`"use server"`, bodies inside `runAction`, `revalidatePath("/hr/roster")` after a write): `saveRosterAction(data)`, `publishRosterAction(data)`, `copyPreviousMonthAction(data)`; each returns the service result.
- Page: `requireUser`, `requirePagePermission(actor, "HR.ROSTER.ACCESS")`; parses `searchParams` (`department`, `mode`, `month`, `from`, `to`, `page`, `size`, `q`) with `gridQuerySchema` (a bad value falls back to the current month / no department, never errors the page, as `leave-balances-page.js` does); loads `rosterQueryService.listDepartments` and, when a department is chosen, `getGrid`; `FORBIDDEN` ⇒ `forbidden()`. Default month = current month in Asia/Kolkata. Renders `RosterToolbar` then `RosterGrid` (Tasks 8-9), or an empty state "Choose a department" / "No employees are assigned directly to this department" (with the RD2 note when `hasChildren`).

- [ ] **Step 1: Write the action test** (mock the service, like the leave actions' tests if present, else assert `runAction` is used and each action revalidates `/hr/roster`).
- [ ] **Step 2: Implement** actions, route files and page.
- [ ] **Step 3: Verify:** `npm run lint`.

---

### Task 8: Toolbar and read-only grid

**Files:**
- Create: `components/roster-toolbar.jsx`, `components/roster-grid.jsx`, `components/roster-period-bar.jsx`
- Test: `test/roster-toolbar.test.jsx`, `test/roster-grid.test.jsx`

**Interfaces:**
- `RosterToolbar({departments, selected: {departmentId, mode, month, from, to, q}})` — client component, navigates by URL (`router.push` with the params; resets `page`). Controls: department `Select` (options grouped by organization), `Tabs` **Month | Date range**; month mode: `Input type="month"` with previous / next buttons; range mode: two `Input type="date"` (the second `min` = first, `max` = first + 30 days) and an inline `FieldError` for an invalid range; search `Input` (Emp No / name).
- `RosterGrid({grid, canSave})` — client; props = the `getGrid` result. Layout: one `Table` inside a card with `overflow-x-auto`; the first two columns (Emp No, Name) `sticky left-0` with theme-token backgrounds; header = weekday letter + day number, holiday days get a `Badge`/dot with a `Tooltip` (holiday name), weekly-grey for Sundays is **not** assumed (rosters rotate offs). Cells render `RosterCell` (Task 9; in this task a read-only `<span>` of the code or "—", greyed when `assigned[date]` is false). `RosterPeriodBar` above the table shows one `Badge` per month touched (Not started / Draft / Published, "Locks on 1 May 18:00"). Server-side pagination (`pageInfo`) below, Emp No order.
- Employee identity shown as **Emp No** and full name only.

- [ ] **Step 1: Write tests** (RTL, helpers in `test-support/dom.js`): toolbar switches between month and range inputs, shows the range error for 32 days, the department options are grouped; grid renders N rows × D day columns, holiday marker with tooltip text, unassigned cells carry `aria-disabled`, status badges show "Draft" / "Published" / "Locked", no `empId` text anywhere, mobile: the scroll container has `overflow-x-auto` and the page wrapper does not.
- [ ] **Step 2: Implement** the three components.
- [ ] **Step 3: Verify:** `npm run lint`.

---

### Task 9: Editable cells, Save, Publish, Copy dialogs

**Files:**
- Create: `components/roster-cell.jsx`, `components/publish-dialog.jsx`, `components/copy-month-dialog.jsx`
- Modify: `components/roster-grid.jsx`, `components/roster-period-bar.jsx`
- Test: `test/roster-cell.test.jsx`, `test/roster-grid-edit.test.jsx`, `test/publish-dialog.test.jsx`, `test/copy-month-dialog.test.jsx`

**Interfaces:**
- `RosterCell({value: {shiftId, code} | null, shifts, disabled, pending: boolean, onChange(shiftId | null)})`. **At most one shadcn `Select` is mounted at a time** (a 50 × 31 grid must not mount 1,550 Radix Selects): inactive cells are plain `<button>`s showing the code; clicking one makes it the active cell, which renders a `Select` opened (`defaultOpen`), items = "— (empty)" + the department's approved codes (code + name, kind shown with a theme-token colour), and closing it deactivates the cell. A cell that differs from the saved value is marked as pending (theme token ring). Disabled (greyed, no button) when `!canEdit`, locked, or `assigned[date]` is false.
- `RosterGrid` keeps `pending: Map<'employmentId|date', shiftId | null>`, shows "N unsaved changes", **Save** (calls `saveRosterAction({departmentId, changes, tokens})`, tokens = each touched period's `token`; on success clears pending and refreshes; on `conflict` shows the message and keeps pending) and **Discard**. While there are unsaved changes the pager links and the toolbar show a toast "Save or discard your changes first" and do not navigate. Save is limited to 2,000 cells (button disabled with a hint above that).
- `RosterPeriodBar` gets a **Publish** button per month (only when that period has `canPublish` and no pending changes) → `PublishDialog({month, department, onConfirm})` (`AlertDialog`: "Publish <March 2027> for <department>? Leave and attendance will read it. You can still change days until it locks on …"); and one **Copy from previous month** button (only when `canEdit`, month mode only, disabled while pending changes exist, tooltip "Save or discard first") → `CopyMonthDialog` which calls `copyPreviousMonthAction({dryRun: true})` on open, shows "Fills <n> empty cells from <Feb 2027>. Skipped: <alreadyFilled> already filled, <notInDepartment> not in this department on that day, <shiftNotAllowed> code no longer allowed, <noSource> nothing to copy", and on confirm calls it with `dryRun: false`.
- All dialogs use shadcn `Dialog` / `AlertDialog`, `sonner` toasts, and the repo's `unwrapAction` for action results (look at how `carry-forward-dialog.jsx` does it).

- [ ] **Step 1: Write tests:** `RosterCell` mounts a `Select` only after a click and unmounts it on close; choosing a code calls `onChange(id)`, "— (empty)" calls `onChange(null)`; disabled cells never become active; grid — editing a cell shows "1 unsaved change", Save sends exactly the changed cells with the right tokens, a `conflict` result keeps the pending edits and shows the message, the pager is blocked while dirty; publish dialog text and confirm calls the action once; copy dialog shows the dry-run counts, confirm calls with `dryRun: false`, Cancel writes nothing; Publish button absent for an incharge (`canPublish: false`) and for a published month.
- [ ] **Step 2: Implement** the components and wire them into the grid and period bar.
- [ ] **Step 3: Verify:** `npm run lint` then `npm run build`.

---

### Task 10: E2E (written, not run), docs and checklist

**Files:**
- Create: `e2e/duty-roster.spec.js`
- Modify: `Version.MD`, `doc/plan/phase-1-platform-foundation.md`, `doc/plan/open-questions.md`, `doc/plan/design-hrm-shift-roster.md`

- [ ] **Step 1: Write `e2e/duty-roster.spec.js`** in the style of `e2e/leave-credits.spec.js`: as admin, open Duty roster, choose a department and a month, set two cells, Save, reload and see them; Copy from previous month shows the counts dialog; Publish the month and see the "Published" badge. **Do not run it** (CLAUDE.md).
- [ ] **Step 2: `Version.MD`:** add an `Added` entry under the newest version heading format (`## [x.y.z] … (build N)`, Keep a Changelog) — "Duty roster (HRM → Attendance): monthly or date-range grid, per-department duty codes, copy from previous month, draft and publish". Do not change the version heading number unless the user asks.
- [ ] **Step 3: Docs:** tick the slice in `doc/plan/phase-1-platform-foundation.md`; add to `doc/plan/open-questions.md` the five "My calls" from the top of this plan under "Shift roster" (as assumptions to confirm); add a status line at the top of `design-hrm-shift-roster.md`: "Slice 1 (grid, draft/publish, copy previous month) built per `plan-hrm-duty-roster.md`; not built: delegations, correction after lock, double shifts UI, pattern fill, overview, read API, import."
- [ ] **Step 4: Final verify:** `npm run lint` and `npm run build`; report to the user the files added, the migration awaiting their approval (`npm run db:migrate` is theirs to run), and the commands to run the tests when they approve: `npm test`, `npm run test:integration`, `npm run test:e2e`. Also tell them to give a head `ROSTER_HEAD` and an incharge `ROSTER_INCHARGE` on the Users screen with the DEPARTMENT scope, one assignment per department.

---

## Self-review (done)

- **Spec coverage:** from-to / month selection (Tasks 4, 8), employee rows with Emp No + name and days across (Task 8), per-cell dropdown of the department's allowed codes (Tasks 3, 9), copy from previous month (Tasks 2, 6, 9), draft + publish (Tasks 5, 6, 9), lock, history, rights, menu, migration (Tasks 1, 5, 6). Design items deliberately cut are listed under "Scope of this slice".
- **Names consistent:** `rosterService.{save,publish,copyPreviousMonth}`, `rosterQueryService.{listDepartments,getGrid}`, `requireRosterRight`, `planCopy`, `copySourceDate`, `lockInstant`/`isLocked` used identically across tasks.
- **Open risk for the builder:** the exact Emp No ordering (numeric) must match `listEmploymentsForRun`'s behaviour (`ORDER BY e.employee_no` there; `employee_no` is `VARCHAR`, the leave code casts with `Number()` — check and keep the roster's order consistent with it).
