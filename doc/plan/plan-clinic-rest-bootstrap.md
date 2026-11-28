# Ahanex Clinic & Rest Bootstrap Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Create `D:\000-Ahanex-Clinic` and `D:\000-Ahanex-Rest` as independent Next.js projects that keep CHAMS's login, security, layout, themes, base tables and Oracle read-only link, with Clinic reading employees, departments and designations from CHAMS through read-only views.

**Architecture:** Copy CHAMS once into Clinic, strip CHAMS-only modules, collapse migrations to a fresh baseline, then copy that stripped base to Rest and diverge. Clinic gets a second read-only MySQL pool to the CHAMS schema (views only) and its own `users` linked to a CHAMS employee. Both keep `src/lib/bis` + `worker/` with their own Oracle account and analytics schema.

**Tech Stack:** Next.js 16, React 19, MySQL 8 (`mysql2`), zod, Argon2id, `oracledb` (thick mode), Vitest, Playwright. **No new dependencies.**

**Spec:** `doc/plan/design-clinic-rest-bootstrap.md`

## Global Constraints

- No new npm dependencies; ask first if one seems needed.
- No `git add` / `git commit` / `git init` / remotes — the user commits manually (every project's step list below ends with lint + build, not a commit).
- Write unit/integration/e2e tests for new code but **do not run** `npm test`, `test:integration`, `test:e2e`, `test:all` until the user approves.
- Run `npm run lint` and `npm run build` at the end of every task that changes code.
- Never copy `.env`, secrets, `storage/`, `node_modules/.cache`, `.next`, `test-results`, `playwright-report`, `.git`. Generate fresh `PASSWORD_PEPPER`, `MFA_ENCRYPTION_KEY`, `FILE_ENCRYPTION_KEY`, `FILE_TOKEN_SECRET`.
- Oracle is SELECT-only through `withOracleReadOnly()`; no Oracle writes anywhere.
- Names — Clinic: package `medinex-clinic`, DBs `medinex_clinic` / `medinex_clinic_test` / `medinex_clinic_bis`, cookie `clinic_session`. Rest: `medinex-rest`, `medinex_rest` / `medinex_rest_test` / `medinex_rest_bis`, cookie `rest_session`.
- Clinic reads CHAMS only through views named `v_clinic_*` with user `clinic_ro` (SELECT on those views only). No sensitive fields in views (no salary, bank, government ID, medical, disciplinary).
- Changing the CHAMS schema (Task 1) and anything touching auth needs the user's approval before it is applied.
- Version in each new project starts at `0.1.0 (build 1)` in `Version.MD`.

## Review Focus

- A linked CHAMS employee is marked LEFT after the Clinic user exists → that user must be refused at login and shown a generic error.
- The same CHAMS employee linked to two Clinic users → must be rejected (one active Clinic user per employee).
- CHAMS database unreachable at Clinic login or user-link time → Clinic login for already-linked users must still work only if policy says so; decision here: **fail closed** with a generic "try again" error, and log it.
- A CHAMS employee with no current `employment_assignments` row (`effective_to IS NULL`) → view must still return the employee with NULL department/designation; Clinic must not crash.
- Cookies are shared across ports on `localhost`: Clinic, Rest and CHAMS dev servers must not read each other's session cookie (distinct cookie names).

---

## Task 1: CHAMS read-only views and `clinic_ro` user (CHAMS repo; needs approval)

**Files:**
- Create: `D:\000-CHAMS\chams\database\migrations\0041_create_clinic_views.sql`
- Test: `D:\000-CHAMS\chams\src\features\employee\integration\clinic-views.test.js`

**Interfaces:**
- Produces: views `v_clinic_campuses(id, organization_id, code, name, status)`, `v_clinic_organizations(id, code, name, status)`, `v_clinic_departments(id, campus_id, parent_department_id, code, name, status)`, `v_clinic_designations(id, organization_id, code, name, status)`, `v_clinic_employees(id, campus_id, organization_id, employee_no, full_name, mobile_no, email, status, joined_on, left_on, department_id, designation_id)`.

- [ ] **Step 1:** Read migrations 0001, 0016, 0026–0027, 0031 to get the *current* column names (0016 changed the campus/organization relationship); adjust the column list above to what exists. Ask the user to approve the final list.
- [ ] **Step 2:** Write the integration test: view returns an ACTIVE employee with their current department/designation; a LEFT employee has `status='LEFT'` and `left_on` set; an employee with no open assignment returns NULL `department_id`/`designation_id`; `SELECT salary`-style sensitive columns do not exist on the view.
- [ ] **Step 3:** Write the migration: `CREATE OR REPLACE VIEW` for each, `v_clinic_employees` LEFT JOINs `employment_assignments` on `effective_to IS NULL`. Create the MySQL user with `CREATE USER IF NOT EXISTS 'clinic_ro'@'%' IDENTIFIED BY '<from env, not in file>'` — put the user/grant statements in `database/ops/clinic_ro.sql.example` (not a migration, no password committed) and `GRANT SELECT` only on the five views.
- [ ] **Step 4:** Run `npm run db:migrate` on CHAMS dev DB (not the test run), confirm `SHOW GRANTS FOR clinic_ro` lists SELECT on views only. Do not run the new integration test until approved.

## Task 2: Create the Clinic folder from CHAMS

**Files:**
- Create: `D:\000-Ahanex-Clinic\` (copy), `.env`, `.env.example`
- Modify: `package.json` (name, version `0.1.0`, `buildNumber` 1), `Version.MD`, `src/app/layout.js` metadata, `.env.example`, `scripts/bump-version.js` paths if hard-coded

**Interfaces:**
- Produces: a runnable copy named `medinex-clinic` that still equals CHAMS functionally.

- [ ] **Step 1:** `robocopy D:\000-CHAMS\chams D:\000-Ahanex-Clinic /E /XD .git .next node_modules\.cache storage test-results playwright-report /XF .env` (copy `node_modules` too so no install is needed).
- [ ] **Step 2:** Search-replace the code name where it is an identifier of *this* app: package name, `SESSION_COOKIE_NAME` default → `clinic_session`, DB defaults → `medinex_clinic`, MFA issuer, `STORAGE_DIR`. Grep for `chams` afterwards; every remaining hit must be a deliberate reference (the CHAMS link in Task 6).
- [ ] **Step 3:** Create `.env` from `.env.example` with fresh secrets (generate with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`), own DB names, own `SEED_ADMIN_*`.
- [ ] **Step 4:** Run `npm run lint` and `npm run build` in the new folder. Expected: both pass.

## Task 3: Strip CHAMS-only modules (in Clinic folder)

**Files (delete):**
- `src/features/{approval,document,doc-category,doc-master,employee,task,review}`
- `src/app/(portal)/{(doc),(document),(hr),(task),approvals}`, `src/app/(portal)/(campus)` if it only serves CHAMS HR
- `database/seeds/{approval-workflows.js,document-masters.js}`
- `e2e/{approvals,doc-categories,doc-masters,doc-step-up,documents,employees,task-module}.spec.js`
- **Modify:** `src/constants/nav.js`, `src/constants/permission-catalogue.js` (+ its test), `src/features/modules` (module picker keeps Settings, BIS and a placeholder Clinic entry), `src/lib/auth/scope.js`, `src/lib/auth/current-user.js` (remove employee references), `database/seed.js`

**Interfaces:**
- Consumes: nothing new. Produces: app builds with only identity, settings, users/roles, audit, BIS, notification, file engine, theme/layout.

- [ ] **Step 1:** Delete the listed folders/files. Check before deleting `review` and `(campus)`: if they contain base features (audit/session review), keep them and note it in the task result.
- [ ] **Step 2:** Fix all imports until `npm run build` passes: remove HR/DOC/TASK/APPROVAL entries from `nav.js` and the permission catalogue; update `permission-catalogue.test.js` expectations accordingly.
- [ ] **Step 3:** Remove references to employees in `scope.js` / `current-user.js` (they will be re-added in Task 6 through the CHAMS repository).
- [ ] **Step 4:** `npm run lint` and `npm run build` pass. `grep -ri "document_\|approval_\|employees" src` returns only intentional hits.

## Task 4: Fresh baseline migrations (Clinic folder)

**Files:**
- Delete: `database/migrations/*` for removed modules: 0029–0039 (documents, approval, document rights/shares/view log), 0031 (employees), 0022 only if sequences are no longer used (keep — Clinic may need numbers).
- Create: new baseline migrations renumbered `0001…` merging the remaining ones in order (security, auth, audit, files, MFA/SMS OTP, password history, permissions, app settings, otp challenges, `users.mfa_disabled`).
- Modify: `database/migrate.js` only if it assumes numbering; `database/seed.js`.

**Interfaces:**
- Produces: `npm run db:migrate` on an empty `medinex_clinic` creates all base tables; `npm run db:seed` creates the forced-password-change admin and role/permission rows.

- [ ] **Step 1:** List the surviving migrations in order; for each, decide keep as-is. **My call:** keep the surviving files unrenumbered *except* delete removed ones and add a note — renumbering risks transcription errors for no gain since there is no data. If a surviving migration references a deleted table, edit it.
- [ ] **Step 2:** In Clinic, drop local `campuses/organizations/departments/designations` and building/floor/room tables from the baseline: edit 0001, 0016, 0026, 0027 so those tables are not created and remove the FKs from other tables (`user_assignment_scopes.scope_id` stays an unconstrained id — the service validates it, rule 8).
- [ ] **Step 3:** Run `npm run db:migrate` then `npm run db:seed` against a fresh empty `medinex_clinic`. Expected: no errors; admin exists with `must_change_password=1`.
- [ ] **Step 4:** Remove the now-orphaned Settings screens (buildings, floors, rooms, campus-details, campus/organization/department/designation masters) from `src/app/(portal)/(settings)` and nav; keep `users`, `roles`, `settings`. `npm run lint` and `npm run build` pass.

## Task 5: Create the Rest folder from the stripped base

**Files:**
- Create: `D:\000-Ahanex-Rest\` (copy of Clinic folder *as of end of Task 3, before Task 4's Clinic-only org-master removal*), `.env`, `.env.example`

**Interfaces:**
- Produces: independent project `medinex-rest` with its own org masters and **no file engine**.

- [ ] **Step 1:** Copy the Task 3 state (not Task 4) so Rest keeps its own campus/organization/department/designation/building masters. If Task 4 is already done, copy and then restore those migrations and Settings screens from CHAMS.
- [ ] **Step 2:** Rename (same list as Task 2 with the Rest names), fresh secrets, `.env.example` without `SFTP_*`, `FILE_*`, `STORAGE_*`, `VIRUS_*`, `UPLOAD_*`.
- [ ] **Step 3:** Remove the file engine: `src/lib/storage`, `src/app/api/files`, `src/features/file`, migrations 0008/0009, profile-photo upload path (replace with initials avatar only if the avatar component requires it — otherwise leave the optional photo URL field unused), `e2e/files*.spec.js`, and the `/settings` file-settings page. Fix imports.
- [ ] **Step 4:** `npm run db:migrate` and `db:seed` on an empty `medinex_rest`; `npm run lint` and `npm run build` pass.

## Task 6: Clinic — read-only CHAMS pool and employee/org repository

**Files:**
- Create: `D:\000-Ahanex-Clinic\src\lib\db\chams-readonly.js`
- Create: `src\repositories\chamsDirectoryRepository.js`
- Create: `src\repositories\test\chams-directory-repository.test.js`
- Modify: `.env.example` (`CHAMS_DB_HOST/PORT/USER/PASSWORD/NAME`, `CHAMS_DB_CONNECT_TIMEOUT_MS`)

**Interfaces:**
- Produces: `getChamsPool(): Pool` (read-only, `connectionLimit` 5, `decimalNumbers:false`, timeout 3 s); in the repository: `findEmployeeById(id: string): Promise<ChamsEmployee|null>`, `searchEmployees({q, page, pageSize}): Promise<{rows, total}>` (bounded page ≤ 50), `listDepartments()`, `listDesignations()`, `listOrganizations()`, `findDepartmentById(id)`, `findOrganizationById(id)`. `ChamsEmployee = {id, campusId, organizationId, employeeNo, fullName, status, departmentId, designationId}`.
- Consumes: Task 1 views only. Every query is a `SELECT … FROM v_clinic_*`; none uses another table.

- [ ] **Step 1:** Write unit tests with a mocked pool: `findEmployeeById` maps a row to `ChamsEmployee`; returns `null` for no row; `searchEmployees` clamps `pageSize` to 50 and orders by `full_name`; a driver error is re-thrown as `ChamsUnavailableError` (new error class in `src/lib/errors.js` following the existing style).
- [ ] **Step 2:** Implement the pool (own file, never shares `mysql.js` pool) and repository (SQL only).
- [ ] **Step 3:** `npm run lint` and `npm run build` pass.

## Task 7: Clinic — own users linked to a CHAMS employee

**Files:**
- Create: `database/migrations/00NN_add_users_chams_employee.sql`
- Modify: `src/features/user/{validations,services,repositories,pages,actions}` (add `chamsEmployeeId`), `src/lib/auth/login*` (active-employee check), `src/lib/auth/scope.js` (department/organization scope ids validated via `chamsDirectoryRepository`)
- Test: `src/features/user/test/user-chams-link.test.js`, `src/features/user/integration/user-chams-link.test.js`, `e2e/user-chams-link.spec.js`

**Interfaces:**
- Produces: `users.chams_employee_id BIGINT UNSIGNED NULL` with `UNIQUE (chams_employee_id)`; `userService.linkEmployee(actor, userId, chamsEmployeeId)`; login throws the existing generic auth error when the linked employee is not `ACTIVE` or CHAMS is unreachable (fail closed).
- Consumes: `chamsDirectoryRepository.findEmployeeById`, `ChamsUnavailableError` (Task 6).

- [ ] **Step 1:** Write unit tests (mocked repository): link rejects unknown employee id; link rejects `status='LEFT'`; link rejects an employee already linked (unique); `login` refuses a user whose employee is LEFT with the same generic error as a bad password; `login` refuses when `ChamsUnavailableError` is thrown and records an audit-safe log line; users with `chams_employee_id IS NULL` (SUPER_ADMIN seed) still log in.
- [ ] **Step 2:** Write migration + implement service (inside `withTransaction`, audit event `USER.EMPLOYEE_LINKED` without PII), validation (zod), action, and the picker in the user form (shadcn `Command`/`Combobox` fed by `searchEmployees`).
- [ ] **Step 3:** Replace local org lookups in assignment scopes with directory repository calls.
- [ ] **Step 4:** `npm run db:migrate`, `npm run lint`, `npm run build` pass. Report the test commands; do not run them.

## Task 8: Oracle link per project

**Files:**
- Modify (both projects): `.env.example` (`ORACLE_*`, `BIS_DB_*`), `src/lib/bis/oracle-config.js` only if it hard-codes CHAMS names, `database/analytics-migrate.js` (target `medinex_clinic_bis` / `medinex_rest_bis`), `worker/bis-worker.js` log prefix, `package.json` scripts keep names
- Modify (Rest): `src/features/bis/datasets` — leave empty registry with one placeholder comment for diet datasets

**Interfaces:**
- Consumes: Oracle account provided by the DBA (SELECT-only), Instant Client path in `ORACLE_CLIENT_LIB_DIR`.

- [ ] **Step 1:** Confirm `src/lib/bis/oracle-sql-guard.js` and its tests are unchanged from CHAMS (copy verbatim).
- [ ] **Step 2:** Run `npm run bis:migrate` against a fresh analytics schema in each project; run `npm run bis:oracle-test` only when the user supplies credentials and approves, since it connects to production Oracle.
- [ ] **Step 3:** `npm run lint` and `npm run build` pass in both.

## Task 9: Project docs and release notes

**Files:**
- Modify (both): `CLAUDE.md` (trim to what exists; Clinic documents the CHAMS link and `clinic_ro`; Rest documents no CHAMS access and the EHR-only link), `README.md`, `Version.MD`, `doc/plan/` (remove CHAMS phase files; add `phase-1-foundation.md` with a checklist), `doc/architecture/*` references to removed modules
- Modify (CHAMS repo): `doc/plan/design-clinic-rest-bootstrap.md` status → implemented

- [ ] **Step 1:** Update docs; keep `doc/development/*` and `doc/ai/*` as they are (still apply).
- [ ] **Step 2:** Add `Version.MD` entry `## [0.1.0] … (build 1)` in each.
- [ ] **Step 3:** Final `npm run lint` and `npm run build` in both projects. Report to the user: what was created, the commands to run the tests, and the items waiting on them (DBA Oracle accounts, approval to apply the CHAMS views, approval to run tests).
