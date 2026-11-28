# Employee Intake, Joining-Date Rules & Profile Completion — Implementation Plan

> **Status 2026-11-24:** Tasks 1-6 and 8 are built. **Task 7 (profile approval subject and the Confirm gate) was removed** together with the approval engine (migration `0061`); the approval-related lines below are history.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Extend the add-employee form with the full intake fields and joining-date limits, send HR straight to the profile page after saving, track profile completion (configurable checklist, list, dashboard %), and gate "Confirm employee" on approval of the Employee Profile document.

**Architecture:** Reuse the existing chain (action → `employeeService` → repositories). The employee, profile row and addresses are written in ONE transaction (`withTransaction`) through the owner services. Completion is *computed* from data against a master checklist (`profile_completion_fields`), never stored. Profile approval is a new approval-engine subject `hr:employee_profile`; "approved and not edited since" is derived from timestamps, so no extra state table.

**Tech Stack:** Next.js 16 App Router (JS), MySQL 8 (`mysql2`, no ORM), zod, React Hook Form, shadcn/ui, Recharts (already installed). No new npm package.

**Spec:** `doc/plan/design-employee-intake-and-profile-completion.md` (approved; default approver = HR manager role; approval resets when the profile is edited).

## Global Constraints

- JavaScript only; Controller → Service → Repository; no business rules in zod schemas or repositories. Strict shadcn (`Field`/`FieldLabel`/`FieldError`), theme tokens, light/dark, mobile width.
- **Needs owner approval before running/applying:** the migration in Task 1 (schema change, new role, permission, workflow seed). Do not run `db:migrate` until approved.
- Every state change records `auditService.record()` in the same transaction; audit rows never hold sensitive values.
- Joining date: back-dating limit = `hr.joining_backdate_max_days` (default **30**, policy ceiling **183** days = 6 months); future limit = `hr.joining_future_max_days` (default **30**).
- Region = **locality**: choosing it sets district, state, nation (nationality) and pincode, read-only, from the existing `localities → districts → states → nationalities` chain.
- Lists paginated; no unbounded queries. Timestamps UTC `DATETIME(3)`.
- **Tests: write unit, integration and e2e code; do NOT run `npm test`, `test:integration`, `test:e2e`, `test:all`.** Report the commands instead.
- **Git: the user commits manually** — no `git add`/`commit` steps.
- Finish with `npm run lint` and `npm run build`, update `doc/plan/phase-1-platform-foundation.md` checklist, add a `Version.MD` entry (keep the `## [x.y.z] … (build N)` heading format).

## Review Focus

- Back-date exactly at the limit (day N allowed, N+1 refused) and across a month/year boundary; future exactly 30 days.
- Policy save with back-date limit 184 → refused with "Joining date back date not more than 6 months"; 0 allowed.
- Empty `joinedOn` (optional today) still defaults to today and is accepted.
- Same-as-permanent address, or only a permanent address given: no duplicate/blank PRESENT row; address `UNIQUE (person_id, kind)` never violated on a rehire (profile exists already → update, don't insert).
- Rehire (`previousPersonId`) must not wipe existing profile fields with blanks.
- Profile edited after approval → Confirm disabled again, server refuses; edited *before* submission → no effect.
- Doctor-only completion fields ignored for non-doctors; an employee with zero counted fields never divides by zero (treated 100 %).
- A user without scope/`HR.PROFILE.VIEW` must not see another department's incomplete-profile rows.

---

## File Structure

| File | Responsibility |
| --- | --- |
| `database/migrations/0060_employee_intake_and_completion.sql` (create) | columns, completion master, settings, role, permissions |
| `database/seeds/approval-workflows.js` (modify) | add `HR_EMPLOYEE_PROFILE` workflow, approver role `HR_MANAGER` |
| `src/features/employee/rules/joiningDate.js` (create) | pure `checkJoiningDate` |
| `src/features/hr-policy/*` (modify) | two new policy keys + ranges + form fields |
| `src/features/employee/validations/employee-validation.js` (modify) | intake fields in `createEmployeeSchema` |
| `src/features/profile/services/profileService.js` (+ repo) (modify) | `createInitial(conn, actor, personId, data)` |
| `src/features/employee/services/employeeService.js` (modify) | validate dates, one-transaction create, return `personId` |
| `src/features/employee/components/employee-form.jsx` (modify) | new fields, auto age, locality cascade, redirect |
| `src/features/profile/completion/*` (create) | master repo/service/rules/query for completion |
| `src/app/(portal)/(settings)/settings/hrm/completion/*` + `nav.js` (create/modify) | master screen |
| incomplete panel + dashboard card (create) | list and % |
| `src/features/profile/approval/profileApprovalSubject.js` (create), `approval/subjects.js` (modify) | approval subject |
| `src/features/employee/services/probationService.js`, `probation-panel.jsx` (modify) | Confirm gate |

---

### Task 1: Migration 0060 (APPROVAL REQUIRED before applying)

**Files:** Create `database/migrations/0060_employee_intake_and_completion.sql`; Test `src/features/profile/integration/intake-schema.test.js`.

**Interfaces — Produces:**
- `person_profiles` new columns: `landline VARCHAR(20) NULL`, `secondary_phone VARCHAR(20) NULL`, `is_doctor TINYINT(1) NOT NULL DEFAULT 0`, `doctor_type_id BIGINT UNSIGNED NULL` (FK `doctor_types`), `grade_id BIGINT UNSIGNED NULL` (FK `grades`).
- `profile_completion_fields (id, campus_id, field_code VARCHAR(40), label VARCHAR(80), section VARCHAR(30), doctor_only TINYINT(1), counts TINYINT(1), sort_order SMALLINT, updated_by, updated_at; UNIQUE(campus_id, field_code))`, seeded per campus with `counts=1` for `DOB, GENDER, BLOOD_GROUP, RELIGION, MOBILE, PERMANENT_ADDRESS, PRESENT_ADDRESS, GRADE` and `counts=0` for `MARITAL_STATUS, NATIONALITY, SECONDARY_PHONE, LANDLINE, LANGUAGES, DOCTOR_TYPE (doctor_only), COUNCIL_REGISTRATION (doctor_only)`.
- `app_settings`: `hr.joining_backdate_max_days='30'`, `hr.joining_future_max_days='30'` (INSERT IGNORE).
- Role `HR_MANAGER` (INSERT IGNORE, `is_system=0`) given `HR.PROFILE.*`, `HR.PROBATION.*`, `HR.EMPLOYEE.*` existing codes; permission `HR.COMPLETION.EDIT` (given to SUPER_ADMIN, ADMIN, HR_MANAGER).
- Header comment in the repo's format (what/why/tables). Follow `migration-standard.md`.

- [ ] **Step 1:** Write the integration test: after migrate, the columns exist, 15 completion rows per campus, both settings keys present, role `HR_MANAGER` exists, re-running the INSERTs adds nothing.
- [ ] **Step 2:** Write the migration. Confirm the next free number first (`ls database/migrations`, last seen 0059).
- [ ] **Step 3:** **Stop and present the SQL to the owner.** Only after approval: `npm run db:migrate`.

### Task 2: Joining-date rule + policy settings

**Files:** Create `src/features/employee/rules/joiningDate.js`, `src/features/employee/test/joining-date.test.js`; Modify `hr-policy-validation.js`, `hrPolicyService.js` (KEYS `joiningBackdateMaxDays`, `joiningFutureMaxDays`), `hr-policy-form.jsx`, `hr-policy-service.test.js`, `hr-policy-validation.test.js`.

**Interfaces — Produces:** `checkJoiningDate({ joinedOn, today, backdateMaxDays, futureMaxDays }) -> { ok: true } | { ok: false, message }` (all dates `YYYY-MM-DD`; `joinedOn` null → ok). Messages exactly: `Joining date cannot be back-dated more than ${n} days.` and `Joining date cannot be more than ${n} days ahead.` Policy range: back-date 0–183, future 0–365 (default 30/30); out-of-range back-date message: `Joining date back date not more than 6 months.`

- [ ] **Step 1:** Tests (table-driven): `today=2026-11-23, back=30`: `2026-10-24` ok, `2026-10-23` refused; `2026-12-23` ok with future 30, `2026-12-24` refused; null ok; year boundary `today=2026-01-10, back=30 → 2025-12-11` ok. Policy validation: `joiningBackdateMaxDays: 184` fails with the 6-month message, `183` passes.
- [ ] **Step 2:** Implement `checkJoiningDate` with the existing `addDays` helper used in `probationService.js` (same import source).
- [ ] **Step 3:** Add the two keys to `POLICY_DEFAULTS`, `POLICY_RANGES`, `KEYS`, the policy form (Joining date section: two number fields with the limits as descriptions), following how `leaveWindowDays` is done.

### Task 3: Intake schema + one-transaction create

**Files:** Modify `employee-validation.js`, `employeeService.js`, `profileService.js`, `profileRepository.js`; Tests `employee-validation.test.js`, `employee-service.test.js`, `src/features/employee/integration/employee-intake.test.js`.

**Interfaces — Produces:**
- `createEmployeeSchema` gains: `mobileNo` **required** (existing regex, no `.nullable()`), `secondaryPhone`, `landline` (optional, same style), `dateOfBirth` (optionalDay, not in the future), `gender` (enum MALE/FEMALE/OTHER, required), `bloodGroupId`, `religionId`, `gradeId` (`id(...)`, required), `isDoctor` (boolean), `doctorTypeId` (optionalId; required when `isDoctor`), `permanent` / `present` = `{ line1, line2?, pincode?, localityId }` and `presentSameAsPermanent` (boolean). Locality supplies district/state; the service derives them (never trusted from the client).
- `profileService.createInitial(conn, actor, personId, data) -> void`: upserts `person_profiles` (rehire: keep stored values where the new value is blank), upserts `PERMANENT`/`PRESENT` rows (state/district derived from `localities → districts`), sets section tokens, audits. Called only by `employeeService.create`.
- `employeeService.create` return becomes `{ id, employeeNo, empId, personId }`; before the transaction it calls `checkJoiningDate` with `hrPolicyService.getPolicy()` values and `campusToday()`, throwing `errors.validation(message)`; it also validates that blood group / religion / grade / doctor type / locality belong to the actor's campus (use `masterChecker`).

- [ ] **Step 1:** Write tests: schema rejects missing mobile; rejects `isDoctor` without `doctorTypeId`; `presentSameAsPermanent` makes `present` optional. Service: back-dated 31 days refused with the exact message; a locality from another campus refused; created person has profile + 2 addresses with derived state/district; a thrown error in `createInitial` rolls back the employee (no person row remains).
- [ ] **Step 2–4:** Implement schema, `createInitial` (+ repository upserts using the existing address/profile SQL helpers), service wiring; keep the Emp ID/No issuing untouched.

### Task 4: Add-employee form and redirect

**Files:** Modify `employee-form.jsx`, `employee-actions.js` (return `personId`), `employee-form.test.jsx`; Modify `employeeService.formOptions` to also return `bloodGroups, religions, grades, doctorTypes`; locality search action `searchLocalities(query)` in `employee-actions.js` returning `[{ id, name, pincode, district, state, nationality }]` (max 20, authorization `HR.EMPLOYEE.ADD`); Test `e2e/employees.spec.js` (add case).

**Interfaces — Produces:** form sections *Personal* (DOB, **age read-only** = whole years from DOB via a pure `ageOn(dob, today)` in `employee/rules/age.js`, gender, blood group, religion, grade), *Contact* (mobile required, secondary phone, landline, email), *Doctor* (check; reveals doctor type), *Addresses* (permanent, "Present same as permanent" check, present). Locality uses the repo's `SearchableSelect`; after a pick, district/state/nation/pincode are displayed read-only. On success: `router.push(\`/hr/employees/${personId}/profile\`)` (confirm the real profile route in `src/app/(portal)/(hr)/hr/employees` before wiring) instead of `/hr/employees`.

- [ ] **Step 1:** Tests: age shows 30 for DOB exactly 30 years before today and 29 the day before; mobile error shown when blank; ticking "same as permanent" hides the present block; successful save navigates to the profile route.
- [ ] **Step 2–3:** Implement; keep the edit mode unchanged (new fields only on create — edit goes through the profile page).

### Task 5: Completion master (settings screen)

**Files:** Create `src/features/profile/completion/{repositories/completionFieldRepository.js,services/completionFieldService.js,actions/completion-actions.js,components/completion-fields-table.jsx,pages/completion-settings-page.js}`, route `src/app/(portal)/(settings)/settings/hrm/completion/page.js` + `loading.js`; Modify `src/constants/nav.js` (Settings → HRM entry, permission `HR.COMPLETION.EDIT`), `permission-catalogue.js`; Tests unit + integration.

**Interfaces — Produces:** `completionFieldService.list(actor) -> [{ id, fieldCode, label, section, doctorOnly, counts }]`; `completionFieldService.setCounts(actor, { fieldCode, counts }) -> void` (audited, campus-scoped). Screen = shadcn table with a `Checkbox`/`Switch` per row ("Counts toward completion"); no add/delete (new fields arrive via migration). Follow `master-crud-pattern` for layout, loading state and permission handling where it applies.

- [ ] **Step 1:** Tests: toggling updates the row and writes an audit event; another campus's row → not found; actor without the right → forbidden.
- [ ] **Step 2–3:** Implement.

### Task 6: Completion calculation, incomplete list, dashboard %

**Files:** Create `src/features/profile/completion/rules/filled.js`, `.../services/completionService.js`, `.../repositories/completionQueryRepository.js`, `.../components/incomplete-profiles-panel.jsx`, `.../components/completion-card.jsx`; Modify `src/features/profile/pages/hr-dashboard-page.js` and the HR layout/sidebar to mount the panel; Tests.

**Interfaces — Produces:**
- `FIELD_RULES: { [fieldCode]: (profileFacts) => boolean }` in `filled.js` (one rule per seeded code; `profileFacts` = one row from the query: profile columns, mobile, address counts, language count, registration count).
- `completionService.percentFor(facts, counted) -> { filled, total, percent }` (`total === 0 → percent 100`; doctor-only fields skipped when `!facts.is_doctor`).
- `completionService.listIncomplete(actor, { page, pageSize }) -> { rows: [{ personId, employeeId, name, percent, enteredBy }], total }` scoped like the employee list (`requireScope`), ACTIVE terms only, `enteredBy` = `persons.created_by` user name, sorted lowest % first.
- `completionService.summary(actor) -> { total, complete, balance, percentComplete }`.

- [ ] **Step 1:** Unit tests for every rule + `percentFor` (zero counted fields, doctor-only skipped, one field unticked changes the %). Integration: ticking a field in the master changes `summary`; an out-of-scope department is absent from `listIncomplete`.
- [ ] **Step 2–4:** Implement; panel shows name, progress bar (shadcn `Progress`), "Entered by", link to profile, pagination; dashboard card shows "N % complete" and "balance" (Recharts donut using theme tokens).

### Task 7: Profile approval subject + Confirm gate

**Files:** Create `src/features/profile/approval/profileApprovalSubject.js`, `profileApprovalService.js`, `profile-approval-actions.js`, `components/submit-for-approval.jsx`; Modify `src/features/approval/subjects.js` (add `"hr:employee_profile"`), `database/seeds/approval-workflows.js` (`["HR_EMPLOYEE_PROFILE", "Employee profile approval", "hr", "employee_profile", "…", "HR_MANAGER"]`), `probationService.js`, `probation-panel.jsx`, profile page header; Tests.

**Interfaces — Produces:**
- Subject entry per `subjects.js` contract: `label: "Employee profile"`, `url: (id) => /hr/employees/${id}/profile`, `viewPermission: "HR.PROFILE.VIEW"`, `context(conn, personId)` from the person's current term (organization/department), `summary(id, actor)` = name, Emp ID, completion %.
- `profileApprovalService.submit(actor, personId)` → starts the request (requires `HR.PROFILE.EDIT`; refuses if one is already pending); `profileApprovalService.status(actor, personId) -> { state: 'NONE'|'PENDING'|'APPROVED'|'REJECTED'|'STALE', decidedAt }` where `STALE` = latest request APPROVED but `decidedAt < max(updated_at over person_profile_sections, person_addresses, person_profiles)` (so any later edit resets it).
- `probationService.confirm` additionally throws `errors.validation("Confirm is available after the employee profile is approved.")` unless `status().state === 'APPROVED'` (checked inside the transaction); the panel disables the button with that text as the reason and shows a "Submit profile for approval" button when state is NONE/REJECTED/STALE.
- Auto-confirm (`autoConfirm`, worker) is **not** changed — flag this to the owner in the final report (it bypasses the gate by design today).

- [ ] **Step 1:** Tests: confirm refused with NONE/PENDING/REJECTED/STALE and allowed with APPROVED; editing a profile section after approval flips APPROVED → STALE; submit twice → second refused; approver sees the request in the inbox (integration, using the approval repository test helpers).
- [ ] **Step 2–4:** Implement; look up request table/column names in `approvalRepository.js` before writing the status query.

### Task 8: Wrap-up

- [ ] **Step 1:** Add e2e coverage in `e2e/employees.spec.js` and `e2e/approvals.spec.js` (add employee → lands on profile; confirm disabled until approved) — written, not run.
- [ ] **Step 2:** `npm run lint` and `npm run build`; fix issues.
- [ ] **Step 3:** Update `doc/plan/phase-1-platform-foundation.md` checklist, `doc/plan/open-questions.md` (completion checklist defaults, auto-confirm bypass, HR_MANAGER role created), and `Version.MD`.
- [ ] **Step 4:** Report what was added and the commands the owner can run: `npm test`, `npm run test:integration`, `npm run test:e2e`.
