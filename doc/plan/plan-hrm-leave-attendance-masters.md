# HRM Leave and Attendance Masters Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> **Repo overrides (CLAUDE.md beat the generic workflow):** the user commits manually, so there are **no `git add` / `git commit` steps**. Tests are written, and run only when the user says so. Gates you run yourself: `npm run lint`, `NODE_ENV=production npm run build`. **The migration is written, shown to the user, and never applied without a go-ahead.** Every list screen follows `.claude/skills/master-crud-pattern` (read it first) and the closest existing dedicated master, `src/features/seniority-level/` (copy file for file: actions, service, repository, validation, form, table, info dialog, three pages, unit and integration tests).

**Goal:** Build the leave and attendance reference data: leave types with entitlement rules per employment category, shifts with the approved department matrix, holidays, and the attendance and leave rule values on the Policy settings page.

**Architecture:** Migration `0052` (tables, Draft 2 seed, rights, setting defaults) -> three dedicated features `leave-type`, `shift`, `holiday` (Server Action -> service -> repository, audit in the same transaction, deactivate never delete) -> the existing `hr-policy` feature gains the new keys -> nav entries in Settings -> HRM settings.

**Tech Stack:** Next.js 16 App Router (JavaScript), shadcn/ui, React Hook Form + zod, MySQL via `mysql2/promise` (no ORM), vitest. No new package.

**Spec:** [`design-hrm-leave-attendance-masters.md`](./design-hrm-leave-attendance-masters.md) (the table definitions, seed and rights there are binding).

## Global Constraints

- Rights `HR.LEAVETYPE.*`, `HR.SHIFT.*`, `HR.HOLIDAY.*` (ACCESS/VIEW/ADD/EDIT); each must also be added to `src/constants/permission-catalogue.js` and granted to SUPER_ADMIN and ADMIN (as migration 0043 did for the category rights).
- Names and codes unique per campus compared without regard to case; a master row is deactivated, never deleted; entitlements are edited in place (audit holds the changed field names and the old/new numbers, no personal data exists here).
- Policy values are seeded defaults from a **draft** policy: shown and editable, never hard-coded in services.
- Lists are paginated or bounded (holidays by year; leave types, shifts, entitlements are small); nav only in `src/constants/nav.js`; theme tokens only; works in light/dark and mobile width.
- Seeded leave types: Casual (CL), Annual (AL), Sick (SL), Leave without pay (LWP), Maternity (ML), Conference (CNFL), Weekly off (WO), National and festival holiday (NFH), Night off (NO), One-hour permission (OHP), Special leave with pay (SLP), Special leave without pay (SLW), ESI leave (ESI), Compensatory off (CO). Maternity (ML, 180 days per occasion, `gender_restriction` FEMALE) and Conference (CNFL, 7 days a year, `doctors_only`) are seeded from the owner's answers, for Permanent and Contract (my default, editable).

## Review Focus

1. **Two entitlement rows for one leave type and category, or a category from another campus:** refused by UNIQUE and the service. -> Task 2.
2. **A WORK shift with no times, a shift that ends before it starts without "crosses midnight", an end equal to the start:** refused with a plain message. -> Task 3.
3. **A holiday duplicated on the same date and name, a date outside the chosen year filter:** refused / not shown. -> Task 4.
4. **Deactivating a leave type or shift that is referenced (entitlements, department matrix):** allowed (history stays) but hidden from pickers; re-activating works. -> Tasks 2-3.
5. **Policy values out of order (day grace above month grace, regularization level 2 below level 1, lock time not HH:MM):** refused on save. -> Task 5.

## File Structure

```
database/migrations/0052_create_leave_attendance_masters.sql
src/features/leave-type/{actions,components,constants,integration,pages,repositories,services,test,validations}/...   (request-types.js in constants)
src/features/shift/...        src/features/holiday/...
src/features/hr-policy/...    (extended)
src/constants/{nav.js,permission-catalogue.js}   (modified)
app routes: src/app/settings/hrm/{leave-types,shifts,holidays}/...   (follow how /settings/hrm/seniority is routed)
```

---

### Task 1: Migration 0052 (GATE)

**Files:** Create `database/migrations/0052_create_leave_attendance_masters.sql`; Test `src/features/leave-type/integration/leave-schema.test.js`.

**Interfaces — Produces:** tables `leave_types`, `leave_entitlements`, `shifts`, `department_shifts`, `holidays` exactly as in the spec "Design" section (engine InnoDB, utf8mb4, `utf8mb4_0900_ai_ci`, UTC `DATETIME(3)` audit columns, FKs, UNIQUEs, CHECKs: `chk_shifts_work_times` = `kind <> 'WORK' OR (start_time IS NOT NULL AND end_time IS NOT NULL)`; `days_per_year >= 0`; `max_balance IS NULL OR max_balance >= 0`); `app_settings` rows with the 14 `hr.*` keys and defaults from the spec (`INSERT IGNORE`); the 14 leave types per campus and the seeded entitlements of the spec (`INSERT IGNORE ... SELECT` joined to `employment_categories` by stage: CL and LWP for all five stages; AL for PERMANENT and CONTRACT with `min_service_months` 12, `max_balance` 24, plus POST_RETIREMENT with 0 days and the carry-forward note; SL for PERMANENT with `excludes_esi` 1; ML for PERMANENT and CONTRACT, 180 days, `PER_OCCASION`; CNFL for PERMANENT and CONTRACT, 7 days, `YEARLY`, lapses); permissions `HR.LEAVETYPE.*`, `HR.SHIFT.*`, `HR.HOLIDAY.*` (12 codes) with `role_permissions` for SUPER_ADMIN and ADMIN. File header comment: what / why / tables, like migration 0043.

- [ ] **Step 1: Write `leave-schema.test.js` (do not run; integration):** all five tables exist; the seeded 14 leave types and their entitlement rows exist for the test campus (CL x5, AL x3, SL x1, LWP x5, ML x2, CNFL x2); ML has `gender_restriction` FEMALE and CNFL has `doctors_only` 1; `UNIQUE (leave_type_id, employment_category_id)` rejects a second row; a WORK shift without times is rejected by the CHECK; a duplicate holiday (campus, date, name) is rejected; the 14 settings keys exist with the spec defaults; the 12 permissions exist and belong to SUPER_ADMIN.
- [ ] **Step 2: Write the migration.**
- [ ] **Step 3: GATE — show the migration to the user and wait for the go-ahead before applying (`npm run db:migrate`).** `npm run lint`.

---

### Task 2: Leave types and entitlement rules

**Files:** Create `src/features/leave-type/**` (template: `seniority-level`) and the routes under `src/app/settings/hrm/leave-types/`; Modify `src/constants/nav.js` (entry "Leave types", `access: "HR.LEAVETYPE.ACCESS"`), `src/constants/permission-catalogue.js`; Test under `leave-type/test` and `leave-type/integration`.

**Interfaces — Produces:**
- `leaveTypeService.{list(actor,{page,pageSize,search}), get(actor,id), create(actor,input), update(actor,id,input), setActive(actor,id,isActive), listActive(actor), getEntitlements(actor,id), saveEntitlements(actor,id,{rows, expectedUpdatedAt})}`; every method authorizes with the `HR.LEAVETYPE.*` right at the actor's campus, writes an audit event in the same transaction (`entityType: "leave_types"`/`"leave_entitlements"`, changed field names and old/new numbers only).
- `leaveTypeSchema` (zod): `code` 1-10 chars `[A-Z0-9]`, upper-cased; `name` 1-100; `isPaid`, `halfDayAllowed`, `countsForWeeklyOff`, `doctorsOnly` booleans and `genderRestriction` in `ANY|FEMALE|MALE`. `entitlementRowSchema`: `employmentCategoryId` (an active category of the campus), `daysPerYear` 0-366 with one decimal, `creditMode` in `MONTHLY|ON_COMPLETION|YEARLY|PER_OCCASION|NONE`, `minServiceMonths` 0-600, `maxBalance` null or 0-366, `lapsesAtYearEnd`, `excludesEsi`, `note` <= 200. `saveEntitlements` replaces the type's set in one transaction: rows with every field empty (`daysPerYear` 0, `creditMode` NONE, no note, no `maxBalance`, `minServiceMonths` 0, not `lapsesAtYearEnd`, not `excludesEsi`) are removed.
- `REQUEST_TYPES` constant in `constants/request-types.js`: `LEAVE`, `HALF_DAY_LEAVE`, `MISSED_PUNCH`, `ONE_HOUR_PERMISSION`, `ON_DUTY`, `COMPENSATORY_OFF` with labels (read by later modules; no screen).
- Screen: list (code, name, paid, half-day, active, "Entitlements"), create/edit forms, an Entitlements dialog with one row per active employment category (days, credit mode select, min service, max balance, lapses, ESI exclusion, note) and a single Save.

- [ ] **Step 1: Write tests (do not run):** unit (validation boundaries: gender restriction outside the list refused, PER_OCCASION accepted; code lower-case becomes upper-case, 11 characters refused, days 366.5 refused, credit mode outside the list refused, a category id of another campus refused; service: each method refused without its right, create audits once and in the transaction, `saveEntitlements` removes empty rows and refuses a stale `expectedUpdatedAt`, deactivation keeps entitlements; components: table shows the seeded rows, Entitlements dialog renders one row per category and posts one save); integration (repository: UNIQUE code/name per campus case-insensitively, entitlement UNIQUE, deactivate/reactivate, `listActive` hides inactive).
- [ ] **Step 2: Implement** repository (SQL only), service, validation, actions, components, pages, routes, nav and catalogue entries.
- [ ] **Step 3: Verify** `npm run lint`.

---

### Task 3: Shifts and the approved department matrix

**Files:** Create `src/features/shift/**` and routes under `src/app/settings/hrm/shifts/`; Modify nav and catalogue; Tests.

**Interfaces — Produces:** `shiftService.{list, get, create, update, setActive, listActive, getDepartments(actor,id), saveDepartments(actor,id,{departmentIds, expectedUpdatedAt})}` with `HR.SHIFT.*` rights and audit. `shiftSchema`: `code` 1-20 `[A-Z0-9]` unique, `name` 1-100, `kind` in `WORK|WEEKLY_OFF|OTHER_OFF`; times `HH:MM` or empty; `kind` WORK requires `startTime` and `endTime`; `endTime` after `startTime` unless `crossesMidnight`, never equal; break inside the shift; punch windows optional and ordered; `isNightShift` boolean. `saveDepartments` replaces the matrix rows of the shift (departments of the campus only, active or not, at most 300). Screen: list (code, name, times, kind, night, active, "Departments"), forms, a Departments dialog with a searchable multi-select of departments (shadcn `Command` + `Popover` or checkboxes, whichever the repo already uses in `employee` filters).

- [ ] **Step 1: Write tests (do not run):** validation (WORK without times, end before start with and without crosses-midnight, end equal to start, break outside the shift, bad time text), service (rights, audit, department of another campus refused, stale token), components (form hides the time fields for off kinds, Departments dialog), integration (CHECK constraint, matrix replace is atomic, a department deactivated later stays mapped).
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Verify** `npm run lint`.

---

### Task 4: Holidays

**Files:** Create `src/features/holiday/**` and routes under `src/app/settings/hrm/holidays/`; Modify nav and catalogue; Tests.

**Interfaces — Produces:** `holidayService.{list(actor,{year,page,pageSize}), get, create, update, setActive}` with `HR.HOLIDAY.*` rights and audit. `holidaySchema`: `holidayDate` a real date between 2000-01-01 and 2100-12-31, `name` 1-150, `holidayType` in `NATIONAL|FESTIVAL|SPECIAL`. The list always filters by a year (default: the campus's current year in Asia/Kolkata) and shows date, weekday, name, type, active.

- [ ] **Step 1: Write tests (do not run):** validation (impossible date such as 2026-02-30, year bounds, type outside the list), service (rights, duplicate date+name refused with a plain message, list only returns the chosen year, audit), component (year selector, form), integration (UNIQUE (campus, date, name), ordering by date).
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Verify** `npm run lint`.

---

### Task 5: Policy settings, records, close-out

**Files:** Modify `src/features/hr-policy/{validations,services,components}/*` and its tests; `Version.MD`; `doc/plan/phase-1-platform-foundation.md`; `doc/plan/open-questions.md` (Create the section "Leave and attendance masters" listing the unconfirmed draft-policy values).

**Interfaces — Consumes:** the 14 `hr.*` keys of Task 1. **Produces:** the Policy settings form shows a new group "Attendance and leave" with those 14 values; `hrPolicyService` reads and saves them in the existing way (same audit and rights). Validation: whole numbers within sensible ranges (grace minutes 0-600, day max <= month max, one-hour per month <= per year, regularization level 2 > level 1, lock day 1-28, lock time `HH:MM`, leave days 1-60, comp-off window 1-365, HOD approval days 1-30).

- [ ] **Step 1: Write/extend tests (do not run):** the validation rules above (each pair out of order is refused), the form renders the new group with the defaults, the service saves and audits changed keys only.
- [ ] **Step 2: Implement** the extension.
- [ ] **Step 3:** Update the phase checklist (a new `[~]` M6 line: built, migration 0052 pending/applied, tests not run), `Version.MD` (Unreleased bullet describing the four screens and the seeded defaults), and `open-questions.md` (draft-policy values; maternity/conference not seeded; request types as constants; legacy import of these masters is a later step).
- [ ] **Step 4: Verify** `npm run lint` and `NODE_ENV=production npm run build`; give the user the commands to run the tests and to apply the migration.

## Self-review

- Spec coverage: tables, seed, rights, settings (Task 1); leave types + entitlements + request-type constant (Task 2); shifts + matrix (Task 3); holidays (Task 4); policy values, records (Task 5). Legacy import is explicitly out of scope (design).
- Names used across tasks: `leaveTypeService`, `shiftService`, `holidayService`, `saveEntitlements`, `saveDepartments`, `REQUEST_TYPES`, the 14 `hr.*` keys.
