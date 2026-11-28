# HRM Wave 2 — Employment, Terms and Automatic Numbering Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> **Repo overrides (CLAUDE.md beat the generic workflow):** the user commits manually, so there are **no `git add` / `git commit` steps**. Tests are **written but not run** until the user approves; every "run" step says which command to hand to the user. The gates you run yourself are `npm run lint` and `NODE_ENV=production npx next build --webpack` (the default Turbopack build currently fails here on the Google-font module, unrelated). **Migrations are written but never applied by you**; show each to the user and wait.

**Goal:** Give every employee an Emp ID (one per employment) and a system-issued Emp No (one per term, each with its own file), with the policy categories, probation, renewals/conversions and re-engagement rules of HR Policy Draft 2, plus a read-only report that rebuilds the old Emp No chains from `medi_hrm`.

**Architecture:** Three levels: `persons` (the human) → `employments` (one per Emp ID) → `employees` (one row per Emp No = a term; the table that already exists). Pure rules live in one dependency-free module (`termRules.js`); one service (`employmentService`) owns Emp ID / Emp No issue and every term change inside one transaction, using `sequenceService`; the employee service calls it. Policy numbers (30-day gap, 180/60/240 probation days, 60-day renewal window) are editable settings in `app_settings`.

**Tech Stack:** Next.js 16 App Router (JavaScript), React 19, shadcn/ui, zod, React Hook Form, `mysql2/promise`, vitest (+jsdom), Playwright; Node ≥ 24 for scripts. **No new npm package.**

**Spec:** [`design-hrm-masters-and-numbering.md`](./design-hrm-masters-and-numbering.md) (approved 2026-11-21). Decisions and evidence: [`Memory.md`](./Memory.md) §10–11. Wave 1 (lookup masters, migration `0042`) is a prerequisite: `staff_groups` must exist.

## Global Constraints

- Layering action → service → repository; multi-step writes in `withTransaction()`; `auditService.record()` in the same transaction; rows are never deleted; history is append-only and effective-dated (CLAUDE.md rules 4–7).
- **Emp ID and Emp No are two separate series per campus**, issued only through `sequenceService.nextNumber(conn, { campusId, documentType })` inside the creating transaction (document types `EMP_ID` and `EMPLOYEE`); never `MAX()+1`, never reused, no HR typing. Legacy numbers are written only by the migration tool (later slice).
- **New Emp No at:** Contract renewal, Contract → Permanent, Trainee/NATS → Contract, every 6-month Post-retirement term. **Probation never changes the number.** A rehire or a retiree re-engaged on a post-retirement contract gets a **new Emp ID**. A Trainee/NATS engaged as Contract keeps the **same Emp ID** only if the gap is ≤ the setting `hr.reengage_max_gap_days` (default 30, calendar days from the earlier term's last day). A transfer between the eight organizations keeps both numbers.
- Stages (fixed, not a master): `NATS`, `TRAINEE`, `CONTRACT`, `PERMANENT`, `POST_RETIREMENT`. Policy values: Contract term 12 months; Trainee 12 months, no extension; NATS 12 months; Post-retirement term 6 months, renewable up to 36 months in total, afterwards consultancy only (outside HRM); probation 6 months (180 days) for new joiners, extension ≤ 60 days, total ≤ 240 days; renewal review starts 60 days before term end; **no automatic extension**.
- Renewal/conversion is **proposed by the system and approved by a person** ("Approve and issue next term", own permission, audited). The M3 approval engine exists (`src/features/approval`) but the approved design uses this simple action; swapping to the engine is a later slice.
- Schema changes need user approval (this design approved them, 2026-11-21); each migration is still shown before applying. Rights are scope-aware by organization/department like `HR.EMPLOYEE.*` (`requireScope`/`scopeAllows`).
- Personal data (names, dates of birth) never goes into a tracked file: analysis output with personal data goes to `database/ops/hr-import/private/` (git-ignored).
- UI per `master-crud-pattern`/`ui-standard.md`: shadcn only, `Field`, compact spacing, `SavingOverlay`, `notify*`, loading skeletons, light/dark, mobile. The login page is not touched.

## Review Focus

Failure modes the design implies that no happy-path task test covers (each gets a test in the named task):

1. **Two things at once:** two renewals of the same term, or a registration racing a renewal, must never create two ACTIVE terms in one employment, the same Emp No/Emp ID twice, or a half-closed term. → Task 4 (unique active term), Task 5.
2. **Date edges:** a 12-month term starting 29 Feb or 31 Aug, a 6-month term ending in February (leap and non-leap), terms that start on a month end. → Task 5 (`termRules`).
3. **Gap boundaries:** gap of exactly 30 days keeps the Emp ID, 31 does not; a new start before the earlier term ended is refused; changing the setting takes effect without a restart; a person whose earlier employment ended as `RESIGNED` (not `COMPLETED`) is always a new Emp ID. → Task 5.
4. **Post-retirement cap:** the 6th 6-month term is allowed (36 months), the 7th is refused with the consultancy message; the person's earlier non-post-retirement terms do not count. → Task 5.
5. **Probation boundaries:** extension of 60 days accepted, 61 refused, a second extension that takes the total past 60 refused; Contract → Permanent creates no probation row, Trainee → Contract does; confirmation before the final review date is allowed only with `confirmedOn` ≥ start. → Task 5, 8.

## File Structure

```
database/migrations/0043_create_employment_categories_and_hr_rights.sql   categories, settings defaults, rights
database/migrations/0044_create_employments_and_terms.sql                 employments, term columns, probations
src/features/employment-category/**        master screen (full master pattern, own folder)
src/features/hr-policy/**                  policy settings (service + page)
src/features/employee/rules/termRules.js   pure rules (no I/O)
src/features/employee/services/employmentService.js   Emp ID / Emp No / terms / engage / next term
src/features/employee/services/probationService.js
src/features/employee/components/ term-history.jsx, probation-panel.jsx, issue-term-dialog.jsx, renewals-table.jsx
src/features/employee/pages/renewals-page.js     + src/app/(portal)/(settings)/settings/hrm/renewals/{page,loading}.js
src/features/employee/import/chain.js            pure chain rebuild / rehire grouping
scripts/hr-import/chain-report.mjs               read-only report on medi_hrm -> database/ops/hr-import/private/
```
Modified: `employeeService.js`, `employeeRepository.js`, `employee-validation.js`, `employee-form.jsx`, `employee-page.js`, `edit-employee-page.js`, `employee-actions.js`, `nav.js`, `permission-catalogue.js`, `database/seed.js`, existing employee tests.

---

### Task 1: Migration 0043 — categories, settings defaults, rights

**Files:** Create `database/migrations/0043_create_employment_categories_and_hr_rights.sql`; Modify `database/seed.js` (categories for campuses that have none), `src/constants/permission-catalogue.js`; Test `src/features/employment-category/integration/employment-category-schema.test.js`.

**Interfaces — Produces:**
- Table `employment_categories(id, campus_id, name VARCHAR(150), stage ENUM('NATS','TRAINEE','CONTRACT','PERMANENT','POST_RETIREMENT'), term_months TINYINT UNSIGNED NULL, max_total_months SMALLINT UNSIGNED NULL, has_probation TINYINT(1), is_pf_esi_eligible TINYINT(1), is_active, legacy_id NULL, audit columns)`; `UNIQUE (campus_id, name)`. `term_months` NULL only for `PERMANENT`; `max_total_months` only for `POST_RETIREMENT` (CHECKs).
- Seed rows per campus: Apprentice – NATS (NATS, 12, no probation, not PF/ESI) · Trainee (TRAINEE, 12, no, not PF/ESI) · Contract (CONTRACT, 12, probation yes, PF/ESI yes) · Permanent (PERMANENT, NULL, probation yes, yes) · Post-retirement contract (POST_RETIREMENT, 6, max 36, no probation, yes). The migration inserts them for existing campuses; `seed.js` inserts them (`INSERT IGNORE`) for campuses that have none, so a fresh database gets them too.
- `app_settings` defaults (`INSERT IGNORE`): `hr.reengage_max_gap_days=30`, `hr.probation_days=180`, `hr.probation_extension_max_days=60`, `hr.probation_total_max_days=240`, `hr.renewal_review_days=60`.
- Rights (all added to the catalogue, the migration, and `HR_*` menus in `PERMISSION_MODULES`; granted to `SUPER_ADMIN` and `ADMIN`): `HR.CATEGORY.ACCESS|VIEW|ADD|EDIT`, `HR.POLICY.ACCESS|VIEW|EDIT`, `HR.RENEWAL.ACCESS|VIEW|EDIT` (EDIT = "Approve and issue next term"), `HR.PROBATION.VIEW|EDIT`. Also `UPDATE permissions SET description` of `HR.EMPLOYEE.EDIT` to drop "change number".

- [x] **Step 1: Write the integration test (do not run)** `employment-category-schema.test.js`: table exists; inserting a `PERMANENT` category with `term_months = 12` fails the CHECK, a `CONTRACT` with NULL `term_months` fails, a non-`POST_RETIREMENT` category with `max_total_months` fails; duplicate name in a campus fails; the five default settings exist with the values above; the 12 right codes exist and `ADMIN` holds them, `VIEWER` does not.
- [x] **Step 2: Write the migration and the catalogue/seed changes** (header comment per `migration-standard.md`).
- [x] **Step 3: GATE — show the migration to the user and wait.** Then tell the user `npm run db:migrate && npm run db:seed` (not run by me). `npm run lint`.

---

### Task 2: Employment category master

**Files:** Create `src/features/employment-category/{repositories/employmentCategoryRepository.js, services/employmentCategoryService.js, validations/employment-category-validation.js, actions/employment-category-actions.js, components/employment-category-form.jsx, components/employment-categories-table.jsx, components/employment-category-info-dialog.jsx, pages/{employment-category-page,create-employment-category-page,edit-employment-category-page}.js}`; route files under `src/app/(portal)/(settings)/settings/hrm/categories/` (`page.js`, `new/page.js`, `[id]/edit/page.js`, three `loading.js`); Modify `src/constants/nav.js` (Settings group "HRM settings" item "Employment categories" at `/settings/hrm/categories`, `HR.CATEGORY.ACCESS`; moved from the HRM module 2026-11-21); Test `test/employment-category-{validation,service,form,table}.test.*`, `integration/employment-category-repository.test.js`, `e2e/hr-categories.spec.js`.

**Interfaces — Produces:** `employmentCategoryService.list(actor) / get(actor,id) / create(actor,input) / update(actor,id,input)`; `listActiveByStage(actor, stages: string[])` (for the term dialogs; no right beyond `HR.RENEWAL.VIEW`/`HR.EMPLOYEE.VIEW` is checked by the caller). Input schema: `{ name, stage, termMonths: int 1–60 | null, maxTotalMonths: int | null, hasProbation: boolean, isPfEsiEligible: boolean }` (+ `isActive` on update). Rules in the service: `termMonths` required unless `stage === "PERMANENT"` (then must be null); `maxTotalMonths` only for `POST_RETIREMENT` and ≥ `termMonths`; **the stage of an existing category cannot change once an employee term uses it**; a category in use cannot be deactivated while it has ACTIVE terms; deactivated, never deleted; audit `CREATE`/`UPDATE`, `entityType: "employment_categories"`.

- [x] **Step 1: Write tests (do not run)** modelled on `doc-category`/`hr-master` tests: validation (blank name, stage not in list, `termMonths` 0 / 61 / 1.5, permanent with a term, contract without one, `maxTotalMonths` on a contract, `maxTotalMonths < termMonths`); service with `authorizationCases` for list/get/create/update (`HR.CATEGORY.VIEW/ADD/EDIT`, campus-wide only), duplicate name → conflict, stage change refused when a term uses it, deactivate refused with active terms, audit once per write in the transaction; form: stage `Select` and the term fields show/hide by stage, the info dialog is present, errors via shadcn `FieldError`; e2e: create "Fixed term pilot" (Contract, 12), see it listed, edit, deactivate.
- [x] **Step 2: Implement** per `master-crud-pattern` (full file set, not config-driven).
- [x] **Step 3: Verify** `npm run lint`; tell the user the vitest/e2e commands.

---

### Task 3: HR policy settings

**Files:** Create `src/features/hr-policy/{services/hrPolicyService.js, validations/hr-policy-validation.js, actions/hr-policy-actions.js, components/hr-policy-form.jsx, pages/hr-policy-page.js}`, route `src/app/(portal)/(settings)/settings/hrm/policy/{page,loading}.js`; Modify `nav.js` (Settings → HRM settings item "Policy settings" at `/settings/hrm/policy`, `HR.POLICY.ACCESS`; moved from the HRM module 2026-11-21); Test `test/hr-policy-{validation,service,form}.test.*`.

**Interfaces — Produces:** `hrPolicyService.getPolicy(): Promise<{ reengageMaxGapDays, probationDays, probationExtensionMaxDays, probationTotalMaxDays, renewalReviewDays }>` — **no actor** (read by other services inside transactions; same 5-second cache as `appSettingsService`, falls back to the defaults when a key is missing or invalid); `hrPolicyService.get(actor)` (needs `HR.POLICY.VIEW`) and `hrPolicyService.save(actor, input)` (needs `HR.POLICY.EDIT`; one audit event `SETTINGS_UPDATED` with old and new values; cache cleared). Ranges: gap 0–365; probation days 30–365; extension max 0–120; total max ≥ probation days and ≤ 540; review days 7–180.

- [x] **Step 1: Write tests (do not run):** validation ranges and the "total ≥ probation days" rule; `getPolicy` returns the defaults for a missing/garbage value and caches for 5 s; `save` needs the right, writes all changed keys and one audit row in one transaction, does nothing (and writes no audit) when nothing changed; `authorizationCases` for `get`/`save`.
- [x] **Step 2: Implement** using `appSettingsRepository.getSetting/upsertSetting` (keys from Task 1).
- [x] **Step 3: Verify** `npm run lint`; vitest command to the user.

---

### Task 4: Migration 0044 — employments, terms, probations

**Files:** Create `database/migrations/0044_create_employments_and_terms.sql`; Test `src/features/employee/integration/employment-schema.test.js`.

**Interfaces — Produces (tables and columns):**
- `employments(id, campus_id, person_id FK, emp_id BIGINT UNSIGNED, started_on DATE, ended_on DATE NULL, end_reason ENUM('RESIGNED','TERMINATED','RETIRED','COMPLETED','ABSCONDED','DECEASED','OTHER') NULL, created/updated audit columns)`; `UNIQUE (campus_id, emp_id)`; `CHECK ((ended_on IS NULL) = (end_reason IS NULL))`; index `(person_id, ended_on)`.
- `employees` (the term): add `employment_id FK NOT NULL`, `employment_category_id FK NOT NULL`, `staff_group_id FK NULL → staff_groups`, `term_start DATE NOT NULL`, `term_end DATE NULL`, `previous_employee_id FK NULL → employees`, `closed_reason ENUM('RENEWED','CONVERTED','COMPLETED') NULL`; `status` becomes `ENUM('ACTIVE','CLOSED','LEFT')`; `employee_no` becomes `BIGINT UNSIGNED`; replace `chk_employees_left` with `CHECK (((status='LEFT') = (left_on IS NOT NULL)) AND ((status='CLOSED') = (closed_reason IS NOT NULL)))`; generated column `active_employment_id` (`IF(status='ACTIVE', employment_id, NULL)`) with `UNIQUE uk_employees_one_active_term` — **at most one ACTIVE term per employment**; keep `uk_employees_campus_number`.
- `employment_assignments`: add `organization_id FK NOT NULL` (history of transfers; `employees.organization_id` stays as the term's **current** organization and is updated with each transfer in the same transaction).
- `employee_probations(id, employee_id FK UNIQUE, started_on DATE, base_days SMALLINT, extension_days SMALLINT DEFAULT 0, mid_review_done_on DATE NULL, final_review_done_on DATE NULL, confirmed_on DATE NULL, audit columns)`; `CHECK (extension_days BETWEEN 0 AND 120)`.
- **Backfill (existing rows are test data, owner decision 2026-11-21):** one `employments` row per existing employee (`emp_id` = row number per campus by `id`; `started_on` = `joined_on` or the creation date; LEFT employees get `ended_on = left_on`, `end_reason = 'OTHER'`); `employment_category_id` = the campus's Permanent category; `term_start` = `started_on`; `employee_no` rewritten to `1..n` per campus via a temporary column (collision-free), then the column type changed; `employment_assignments.organization_id` = the employee's organization; `document_sequences`: `EMP_ID` and `EMPLOYEE` set to `n` per campus.

- [x] **Step 1: Write the integration test (do not run):** the new tables/columns exist; a second ACTIVE term for the same employment fails with `ER_DUP_ENTRY` while a CLOSED + ACTIVE pair succeeds; `status='CLOSED'` without a reason fails the CHECK, `LEFT` without `left_on` fails; `employments` with `ended_on` and no reason fails; duplicate `emp_id` in a campus fails; `extension_days = 121` fails; `employee_no` accepts a number above 2^31.
- [x] **Step 2: Write the migration** with a header comment per the standard.
- [x] **Step 3: GATE — show the migration to the user and wait.** Give the user a **rehearsal checklist** to run on a copy of the dev database first: counts `employees = employments`, no NULL `employment_id`/`employment_category_id`, `MAX(employee_no) = n`, `document_sequences` values, and that `/hr/employees` still opens. Then `npm run db:migrate` (not run by me). `npm run lint`.

---

### Task 5: Term rules and the employment service

**Files:** Create `src/features/employee/rules/termRules.js`, `src/features/employee/services/employmentService.js`; Modify `src/features/employee/repositories/employeeRepository.js` (term/employment queries listed below); Test `test/term-rules.test.js`, `test/employment-service.test.js`, `integration/employment-service.test.js`.

**Interfaces — `termRules.js` (pure, no imports):**
- `STAGES`, `STAGE_LABELS`.
- `addMonths(day: "YYYY-MM-DD", months: number): "YYYY-MM-DD"` — calendar month add with the day clamped to the month's last day (31 Aug + 6 → 28/29 Feb).
- `termEnd(startDay, termMonths | null): string | null` — the last day of the term: `addMonths(start, months)` minus one day (1 Jun 2026 + 12 → 31 May 2027); NULL when `termMonths` is NULL.
- `dayBefore(day)`, `daysBetween(fromDay, toDay): number` (calendar days, `to − from`).
- `nextStageOptions(stage): { renew: stage | null, convert: stage | null }` — `CONTRACT → {renew: CONTRACT, convert: PERMANENT}`; `POST_RETIREMENT → {renew: POST_RETIREMENT, convert: null}`; all others `{null, null}`.
- `closeReasonFor(fromStage, toStage): "RENEWED" | "CONVERTED"`.
- `postRetirementMonthsUsed(terms: {termStart, termEnd}[]): number` and `canAddPostRetirementTerm(usedMonths, newTermMonths, maxTotalMonths): { ok: boolean, reason?: string }` (reason mentions "consultancy").
- `sameEmploymentAfterTraining({ lastEndedOn, lastEndReason, lastStage, newStart, maxGapDays }): boolean` — true only when `lastStage ∈ {NATS, TRAINEE}`, `lastEndReason === "COMPLETED"`, `0 ≤ daysBetween(lastEndedOn, newStart) ≤ maxGapDays`; a start before `lastEndedOn` throws `RangeError`.
- `needsProbation({ category, previousStage }): boolean` — `category.hasProbation && previousStage ∈ {null, NATS, TRAINEE}`.
- `probationSchedule(startDay, baseDays): { endsOn, midReviewFrom, midReviewTo, finalReviewFrom, finalReviewTo }` — `endsOn = startDay + baseDays − 1`; reviews at days 85–95 and 145–155 counted from the start day as day 1.
- `canExtendProbation({ extensionDays, addDays, baseDays, maxExtension, maxTotal }): { ok, reason? }` — refuses `addDays < 1`, `extensionDays + addDays > maxExtension`, or `baseDays + extensionDays + addDays > maxTotal`.
- `renewalDaysLeft(termEndDay, todayDay): number`; `isInRenewalWindow(termEndDay, todayDay, reviewDays): boolean` (true when `0 ≥ left − reviewDays`, including overdue).

**Interfaces — `employmentService` (server; every method takes `conn` from the caller's `withTransaction`, **no permission checks** — the calling service authorizes):**
- `issueEmpId(conn, campusId): Promise<number>` and `issueEmpNo(conn, campusId): Promise<number>` via `sequenceService.nextNumber` (`EMP_ID`, `EMPLOYEE`).
- `openNewEmployment(conn, actor, { personId, startedOn }): Promise<{ employmentId, empId }>`.
- `openTerm(conn, actor, { employmentId, personId, organizationId, categoryId, staffGroupId, startedOn, termStart, departmentId, designationId, previousEmployeeId }): Promise<{ employeeId, employeeNo }>` — inserts the `employees` row (`term_end` from `termEnd(termStart, category.termMonths)`), its first assignment (with `organization_id`), a probation row when `needsProbation(...)`, one audit event.
- `engage(conn, actor, input)` — for an **existing person** (`personId`) or a new one: finds the person's latest employment; if `sameEmploymentAfterTraining(...)` (settings via `hrPolicyService.getPolicy()`) it **reopens** that employment (`ended_on`/`end_reason` set to NULL, audited as `EMPLOYMENT_REOPENED`) and opens the new term with `previousEmployeeId` = the last term; otherwise `openNewEmployment` + `openTerm`.
- `issueNextTerm(conn, actor, { employeeId, action: "RENEW" | "CONVERT", categoryId, termStart }): Promise<{ employeeId, employeeNo }>` — `SELECT … FOR UPDATE` on the current term; requires `status = ACTIVE`, an allowed `nextStageOptions(stage)[action]`, a category of that stage that is active, `termStart > current.term_start`, and (for `POST_RETIREMENT`) `canAddPostRetirementTerm`; closes the current term (`CLOSED`, `closed_reason`, `term_end = dayBefore(termStart)`, its open assignment closed the same day), opens the next (no probation: `previousStage` is CONTRACT/POST_RETIREMENT), copies organization, department, designation and staff group; one audit event `TERM_ISSUED` naming both numbers; a duplicate or race ends as `errors.conflict("This term was already changed. Refresh and check.")`.
- `endEmployment(conn, actor, { employeeId, leftOn, reason })` — sets the term `LEFT`/`left_on` and the employment `ended_on`/`end_reason` (used by the employee service; a `TRAINEE`/`NATS` term finishing normally uses reason `COMPLETED`).
- Repository additions (all `conn = db` last, named columns): `getTermForUpdate(id, conn)`, `insertEmployment`, `findLatestEmployment(personId, conn)`, `reopenEmployment`, `closeTerm`, `insertTerm`, `listTermsOfEmployment(employmentId)`, `findCategory(id)`.

- [x] **Step 1: Write `term-rules.test.js` (do not run)** with the exact values: `addMonths("2026-08-31", 6) === "2027-02-28"`, `addMonths("2027-08-31", 6) === "2028-02-29"`, `addMonths("2028-02-29", 12) === "2029-02-28"`; `termEnd("2026-06-01", 12) === "2027-05-31"`, `termEnd("2026-01-31", 6) === "2026-07-30"`; `termEnd(x, null) === null`; `nextStageOptions` for all five stages; `sameEmploymentAfterTraining` true at gap 0, 1, 30, false at 31, false when `lastEndReason` is `RESIGNED` or `lastStage` is `CONTRACT`, throws `RangeError` when `newStart < lastEndedOn`; `canAddPostRetirementTerm(30, 6, 36).ok === true` and `(36, 6, 36).ok === false` with "consultancy" in the reason; `postRetirementMonthsUsed` counts only the given terms; `needsProbation` true for a new Contract/Permanent joiner and for Trainee → Contract, false for Contract → Permanent and Post-retirement; `probationSchedule("2026-06-01", 180)` → `endsOn "2026-11-27"`, mid review `2026-08-24`..`2026-09-03`, final `2026-10-23`..`2026-11-02`; `canExtendProbation` accepts 60, refuses 61, refuses 30 + 31, refuses when `180 + ext + add > 240`, refuses 0 and −1; `isInRenewalWindow` true at 60 days left and when overdue, false at 61.
- [x] **Step 2: Write `employment-service.test.js` (mocked repositories/sequence; do not run):** `issueEmpNo`/`issueEmpId` call the sequence with the right document type and the caller's connection and throw without one; `engage` reopens the earlier employment within the gap and opens a new employment beyond it or after `RESIGNED`; `issueNextTerm` closes then opens in that order inside the supplied transaction, copies organization/department/designation/staff group, refuses an inactive or wrong-stage category, a non-ACTIVE term, `termStart` not after the current start, a 7th post-retirement term, a `PERMANENT`/`TRAINEE`/`NATS` term, and `CONVERT` for post-retirement; writes exactly one audit event naming old and new numbers; maps a duplicate-key error to `conflict`.
- [x] **Step 3: Write `integration/employment-service.test.js` (do not run):** against MySQL, **two concurrent `issueNextTerm` calls for the same contract** end with exactly one new term and one `conflict`; numbers are unique and strictly increasing across 20 parallel `registerNew` calls (Review Focus 1); a rolled-back transaction gives the numbers back (no gap from errors); post-retirement 6 terms succeed, the 7th is refused (Review Focus 4).
- [x] **Step 4: Implement** `termRules.js` (plain date math on `YYYY-MM-DD` strings via UTC `Date`, no time-zone dependence), `employmentService.js`, and the repository functions.
- [x] **Step 5: Verify** `npm run lint`; hand the user `npx vitest run src/features/employee` and the integration command.

---

### Task 6: Employee feature uses employments and terms

**Files:** Modify `employeeService.js`, `employeeRepository.js`, `employee-validation.js`, `employee-actions.js`, `components/employee-form.jsx`, `pages/{employee-page,edit-employee-page,create-employee-page}.js`; Create `components/term-history.jsx`; Modify existing tests under `src/features/employee/test/` and `integration/`, `e2e/employees.spec.js`.

**Interfaces — Produces / changes:**
- `createEmployeeSchema` gains `employmentCategoryId` (required), `staffGroupId` (optional), `previousPersonId` (optional — "this person worked here before", Task 6 step 4), and **no** `employeeNo`. `updateEmployeeSchema`: **`employeeNo` removed**; `organizationId` allowed (transfer); `endReason` (required when `status = LEFT`, one of the `end_reason` values); `staffGroupId`.
- `employeeService.create` → `withTransaction`: `employmentService.engage(...)` (or `openNewEmployment` + `openTerm` for a brand-new person); returns `{ id, employeeNo, empId }`. The audit summary names both numbers.
- `employeeService.update`: **organization transfer** = same term, same numbers, a new assignment with the new `organization_id` effective on the date entered, `employees.organization_id` updated in the same transaction; requires `scopeAllows` for the **target** organization/department and an active department/designation of the target organization; leaving calls `employmentService.endEmployment`.
- `employeeService.get` returns `{ ..., empId, terms: [{ employeeNo, stage, categoryName, termStart, termEnd, status, closedReason }] }`; the list shows Emp ID, Emp No, stage and category; **the default list status stays ACTIVE and hides CLOSED terms**; filters gain `stage`.
- `employeeService.searchPersonsForReengagement(actor, q): { personId, name, lastEmpId, lastEndedOn, lastStage }[]` (needs `HR.EMPLOYEE.ADD`, bounded, campus-scoped) for the form's "worked here before" picker.
- The form: Emp No becomes read-only text on edit; the create form has Category (grouped by stage), Staff group, and the optional previous-person picker; a transfer shows the organization `Select` with a hint that the numbers stay the same.
- The `HR.EMPLOYEE.EDIT` right no longer allows changing a number.

- [x] **Step 1: Update and add tests (do not run):** service — create issues a numeric Emp No and an Emp ID (mock `employmentService`), one audit event, a Trainee category creates no probation but a Contract category does; creating for `previousPersonId` goes through `engage`; update refuses `employeeNo` (stripped by the schema), refuses leaving without an `endReason`, performs a transfer keeping both numbers and writing one new assignment with the new organization, refuses a transfer to an organization/department outside the actor's scope and to an inactive department, refuses changing the organization of a LEFT or CLOSED term; `searchPersonsForReengagement` authorization and bound; component — number field is read-only, category/staff-group fields, transfer hint; e2e — register an employee (Emp ID and Emp No shown, number not editable), transfer to another organization (numbers unchanged, history shows both organizations), mark as left with a reason.
- [x] **Step 2: Implement** the service/repository/validation changes; keep every existing behaviour (scope checks, placement checks, assignment history) unchanged except as listed.
- [x] **Step 3: Verify** `npm run lint` and `NODE_ENV=production npx next build --webpack`; hand the user the test commands.

---

### Task 7: Renewals — proposal list and "Approve and issue next term"

**Files:** Create `src/features/employee/pages/renewals-page.js`, `components/renewals-table.jsx`, `components/issue-term-dialog.jsx`, route `src/app/(portal)/(settings)/settings/hrm/renewals/{page,loading}.js`; Modify `employee-actions.js` (`issueNextTermAction`), `employeeService.js` (`listRenewals`, `issueNextTerm`), `employeeRepository.js` (`listTermsEndingBefore`), `nav.js` (Settings → HRM settings item "Renewals" at `/settings/hrm/renewals`, `HR.RENEWAL.ACCESS`; moved from the HRM module 2026-11-21); Test `test/renewals-*.test.*`, `e2e/renewals.spec.js`.

**Interfaces:** `employeeService.listRenewals(actor, query)` — needs `HR.RENEWAL.VIEW` via `requireScope`; returns ACTIVE terms whose `term_end` is within `renewalReviewDays` of today (Asia/Kolkata) or overdue, in the actor's scope, bounded and paginated (`PAGE_SIZE`), each with `daysLeft`, `stage`, `nextOptions: nextStageOptions(stage)`, probation status. `employeeService.issueNextTerm(actor, employeeId, { action, categoryId, termStart })` — needs `HR.RENEWAL.EDIT` with `scopeAllows` for the term's organization/department, then `withTransaction(employmentService.issueNextTerm)`; the action revalidates `/hr/renewals` and `/hr/employees`. The dialog offers Renew / Convert to permanent only where `nextStageOptions` allows, a category `Select` limited to the target stage, a start date defaulting to the day after `term_end`, and the sentence "Without approval the contract ends on its end date" (no automatic extension).

- [x] **Step 1: Write tests (do not run):** service — `authorizationCases` for `listRenewals` (`HR.RENEWAL.VIEW`, scoped) and `issueNextTerm` (`HR.RENEWAL.EDIT`, scoped: right scope allowed, other organization refused); list excludes terms ending in 61 days, includes 60 and overdue; permanent/trainee/NATS terms listed with no action; component — dialog shows only the allowed actions per stage, default start date, error message shown on conflict; e2e — a contract ending in 10 days appears, "Approve and issue next term" creates the next Emp No, the old term shows as closed in the history, the list no longer shows it.
- [x] **Step 2: Implement.**
- [x] **Step 3: Verify** `npm run lint`; hand the user the test commands.

---

### Task 8: Probation

**Files:** Create `src/features/employee/services/probationService.js`, `components/probation-panel.jsx`, `actions/probation-actions.js`; Modify `edit-employee-page.js` (panel under the employee form); Test `test/probation-service.test.js`, `test/probation-panel.test.jsx`, `integration/probation.test.js`.

**Interfaces:** `probationService.get(actor, employeeId)` (needs `HR.PROBATION.VIEW`, scope of the employee; returns the row plus `endsOn`, review windows, `status: "IN_PROGRESS" | "CONFIRMED" | "OVERDUE"`, or `null` when the term has no probation); `recordReview(actor, employeeId, { kind: "MID" | "FINAL", doneOn })`; `extend(actor, employeeId, { days, reason })`; `confirm(actor, employeeId, { confirmedOn })` — all need `HR.PROBATION.EDIT` and the same scope, run in `withTransaction`, audit once, and use `termRules.canExtendProbation` / `probationSchedule` with `hrPolicyService.getPolicy()`. Rules: no change after `confirmed_on`; `confirmedOn ≥ started_on`; extension only before `confirmed_on`; reasons stored only in the audit event (no free text column).

- [x] **Step 1: Write tests (do not run):** boundaries from Review Focus 5 (extend 60 ok, 61 refused, second extension past the total refused, 0/−1 refused), confirm sets the date and blocks later extension, review dates must be on or after `started_on`, no row → `get` returns `null`, `authorizationCases` for each method, panel renders status and disables actions after confirmation; integration — extension persists and `ends_on` moves, a probation row exists for a Trainee → Contract registration and not for Contract → Permanent.
- [x] **Step 2: Implement.**
- [x] **Step 3: Verify** `npm run lint`; hand the user the test commands.

---

### Task 9: Old Emp No chain report (read-only analysis of `medi_hrm`)

**Files:** Create `src/features/employee/import/chain.js`, `scripts/hr-import/chain-report.mjs`; Modify `.gitignore` (add `database/ops/hr-import/private/`); Test `test/chain.test.js`.

**Interfaces — `chain.js` (pure):** `buildChain(sources): { terms: { empNo, firstDate, lastDate, sources: string[] }[], issues: string[] }` where `sources = { current: {empNo}, contracts: [{empNo, start, end}], logs: [{empNo, doj}], activity: [{source, empNo, firstDate, lastDate}] }`; terms sorted by `firstDate`; `issues` ⊆ `current_no_missing_from_contracts`, `number_only_in_activity`, `overlapping_terms`, `gap_over_365_days`, `current_no_has_no_activity`, `doj_after_first_activity`. `groupRehireCandidates(rows: { emId, emNo, name, dob, doj, active }[]): { key, members: [...] }[]` — same normalized name (`dedupeKey` from the Wave 1 cleaner) and date of birth, ≥ 2 distinct `emId`.
**`chain-report.mjs`:** same safety as `extract.mjs` (`LEGACY_DB_*`, `assertSelectOnly`, READ ONLY session, identifiers fixed in code). Sources (verified columns, 2026-11-21): `hrm_emp_contract_detl(em_id, em_no, em_cont_start, em_cont_end)`, `hrm_emplog_contract(em_id, em_no, em_doj)`, `hrm_emp_master(em_id, em_no, em_name, em_dob, em_doj, em_status)`, and per-number first/last dates from `punch_master.duty_day`, `hrm_duty_plan.duty_day`, `doctor_dutyplan.duty_day`, `hrm_emp_wage_log.changed_date`, `hrm_halfdayrequest.leavedate` (all keyed `emp_id`, `em_no`; aggregate with `GROUP BY emp_id, em_no`). Outputs in `database/ops/hr-import/private/` (**contains personal data, git-ignored**): `chains.csv` (em_id, seq, em_no, first_date, last_date, sources), `exceptions.csv` (em_id, issue), `rehire-candidates.csv`, and a printed summary of counts only. Refuses to run if the private folder is not git-ignored.

- [ ] **Step 1: Write `chain.test.js` (do not run):** a person with three numbers in the contract table yields three ordered terms; a number seen only in punch data becomes a term with `number_only_in_activity`; a current number missing from contracts → `current_no_missing_from_contracts`; overlapping ranges flagged; a gap over 365 days flagged; two rows with the same name (differing case/spacing) and date of birth but different `emId` form a rehire candidate group, different dates of birth do not; a name with Malayalam letters groups correctly.
- [ ] **Step 2: Implement** `chain.js` and the script (aggregations in SQL, joins in memory; one query per table, no per-person queries).
- [ ] **Step 3: Verify** `npm run lint`. Then run the script once (read-only, credentials passed in memory like the Wave 1 extractor, never printed) and report the counts: people, with ≥ 2 numbers, per issue type, rehire-candidate groups.

---

### Task 10: Close-out and review

**Files:** Modify `Version.MD`, `doc/plan/phase-1-platform-foundation.md` (M6 Wave 2 checklist), `doc/plan/open-questions.md` (new working assumptions: probation not applied to post-retirement contracts; stage derived from category; probation in its own table; `is_pf_esi_eligible` flag), `doc/plan/Memory.md`, `database/seed.js` header comment.

- [ ] **Step 1: Update the docs** and `.env.example` if anything new was added (nothing expected).
- [ ] **Step 2: Final gates:** `npm run lint`; `NODE_ENV=production npx next build --webpack`; report results.
- [ ] **Step 3: One fresh whole-change reviewer** (most capable model) with the design, this plan, its Review Focus and the ledger of rulings; sort findings, fix Critical/Important in one pass with tests, defer Minors in `Memory.md`.
- [ ] **Step 4: Hand over:** what was added, the commands (`db:migrate` after approval of both migrations in order, `db:seed`, tests, `chain-report`), and the open items. The actual employee import (using the chains and rehire groups) is a separate slice with its own plan.

---

## Self-review (2026-11-21)

- **Spec coverage:** model and numbering → Tasks 4–6; same-ID gap rule, rehire and post-retirement → Task 5; policy categories → Tasks 1–2; probation → Tasks 1, 5, 8; transfers keep both numbers → Task 6; approve action → Task 7; settings → Tasks 1, 3; edit-number right removed → Tasks 1, 6; chain dry run and rehire groups → Task 9. Out of scope and called out: the employee data import itself, leave/attendance/payroll, appraisal/probation review forms, separation workflow, swapping to the M3 engine.
- **Type consistency:** `nextStageOptions`, `termEnd`, `canAddPostRetirementTerm`, `sameEmploymentAfterTraining`, `needsProbation`, `probationSchedule`, `canExtendProbation`, `isInRenewalWindow`, `employmentService.{issueEmpId, issueEmpNo, openNewEmployment, openTerm, engage, issueNextTerm, endEmployment}`, `hrPolicyService.getPolicy()` are defined once (Tasks 3, 5) and used by the same names in Tasks 6–8.
- **Designer's rulings:** stage is derived from the category (no `stage` column on `employees`, avoids drift); probation is a 1:1 table, not columns on every term; `employee_no` becomes numeric with the existing `EMPLOYEE` sequence; `employees.organization_id` stays as the current organization and `employment_assignments.organization_id` is the history; post-retirement terms have no probation and category flags are limited to `has_probation` and `is_pf_esi_eligible` until the leave/statutory slices; the "let the contract end" outcome is the existing mark-as-left flow, not a new action.
