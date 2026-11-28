# Employee Profile 1 — Foundation and the four everyday sections Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> **Repo overrides (CLAUDE.md beat the generic workflow):** the user commits manually, so there are **no `git add` / `git commit` steps**. Tests are **written but not run** until the user approves; every "run" step says which command to hand to the user. The gates you run yourself are `npm run lint` and `NODE_ENV=production npx next build --webpack`. **Migrations are written but never applied by you**; show each to the user and wait. Plans live in `doc/plan/`. Do **not** use python on this machine (not installed): edit files with the Edit tool or node.

**Goal:** The profile page of a person (`/hr/employees/[id]/profile`): header card, section navigation, and four non-sensitive sections — **Personal, Contact and addresses, Languages, Verification** — each with its own Save, plus the access, scope and concurrency foundation every later profile plan uses.

**Architecture:** One typed table per section keyed by `person_id` (design Option A). A small `profileAccess` helper decides access from the person's **current employment term** (organization/department scope). Every section save is its own transaction with an audit row and an optimistic-lock check (`updated_at`). A shared `ProfileSection` card gives every section the same Save / saved-tick / unsaved-warning behaviour.

**Tech Stack:** Next.js 16 App Router (JavaScript), React 19, shadcn/ui, zod, React Hook Form, `mysql2/promise`, vitest (+jsdom), Playwright. **No new npm package.**

**Spec:** [`design-employee-profile.md`](./design-employee-profile.md) (approved 2026-11-22, with its "Answers from the builder check" and "Decided by the owner" sections). Patterns to copy: `src/features/employee/**` (service/scope/audit shape), `src/features/employment-category/**` (master screen), `src/features/hr-policy/components/hr-policy-form.jsx` (form + `SavingOverlay` + `notify*`).

## Global Constraints

- Layering action → service → repository (SQL only). Every service method authorizes **on the server** (right **and** data scope), audits in the **same transaction** (`auditService.record`), never logs or audits values of sensitive fields (none in this plan). Rule 1: the profile belongs to the **person**, not to an Emp No term. Lists are bounded (rule 16).
- **Scope of a person (owner-confirmed security boundary):** the person's **current employment term** (the ACTIVE term; if none, the most recent term) decides: its `organization_id` and the open assignment's `department_id` are checked with `scopeAllows` exactly as `HR.EMPLOYEE.*` does. A user holding the right **campus-wide** (`scope.all`) sees everyone. A person with **no employment at all** is visible only to campus-wide users. HR of organization A never opens a person who now works in organization B.
- Rights: `HR.PROFILE.ACCESS|VIEW|EDIT` (scope-aware), granted to `SUPER_ADMIN` and `ADMIN`; **not** to `VIEWER`. VIEW shows the page read-only; EDIT is needed for every Save (button absent **and** server refuses).
- **Optimistic lock (one token per person and section):** the lock tokens live in a small table `person_profile_sections(person_id, section ENUM('PERSONAL','CONTACT','LANGUAGES','VERIFICATION'), updated_at DATETIME(3), PRIMARY KEY (person_id, section))`, **not** in the section tables' own `updated_at` (a section can write several tables, and one section's write must never change another section's token). Each section save carries the `updatedAt` it loaded (ISO string with milliseconds); inside the transaction `profileRepository.touchSection(personId, section, expectedUpdatedAt, conn): Promise<string>` does `UPDATE person_profile_sections SET updated_at = <new now(3)> WHERE person_id = ? AND section = ? AND updated_at = ?` and must change one row, else `errors.conflict("This section was changed by someone else. Reload and try again.")`; when `expectedUpdatedAt` is `null` (the section was never saved) it `INSERT`s the token row, and a concurrent first insert ending in `ER_DUP_ENTRY` is the same conflict. It returns the new token, which the save returns to the client. Section-data writes happen only after the token check passes.
- Master values (blood group, religion, nationality, state, district, locality) come from the Wave 1 masters. A master value **deactivated since** stays displayed and can be saved unchanged; choosing a **new** inactive or other-campus value is refused.
- UI per `ui-standard.md` / `master-crud-pattern`: **strict shadcn** (`Card`, `Field`, `FieldLabel`, `FieldDescription`, `FieldError`, `Select`, `Input`, `Textarea`, `Switch`/`Checkbox`, `Button`, `Tabs`/`Select` for navigation), theme tokens only (no hex), light/dark, mobile width, `SavingOverlay`, `notifySaved`/`notifyError`, loading skeletons. The login page is not touched.
- Schema changes need user approval (the design is approved); each migration is still shown before applying. No change to login, sessions or `src/lib/auth`.

## Review Focus

1. **The scope boundary:** a scoped user of organization A gets Forbidden for a person whose current term is in organization B, but a **campus-wide** user and a user scoped to B do not; a person with no employment is refused to scoped users. → Task 2.
2. **Two people saving the same section:** the second is refused, nothing is half-written, the page tells them to reload. → Task 3.
3. **View without edit:** a VIEW-only user sees the page but no Save control, and the server refuses a forged save. → Tasks 3, 4.
4. **Dates and text:** a date of birth in the future or before 1900, a notice period of −1 or 1000 days, a pincode with letters, an over-long remark are refused with plain messages. → Task 3.
5. **A deactivated master value:** a profile pointing at a blood group deactivated later still shows it and saves unchanged; picking a different inactive one is refused. → Task 3.

## File Structure

```
database/migrations/0048_create_person_profiles.sql        person_profiles, person_addresses, person_languages, person_verifications, rights
src/features/profile/lib/profile-constants.js              languages, kinds, marital statuses, genders
src/features/profile/repositories/profileRepository.js     SQL only
src/features/profile/services/profileAccess.js             scope + right for a person
src/features/profile/services/profileService.js            get + four section saves
src/features/profile/validations/profile-validation.js     zod schemas per section
src/features/profile/actions/profile-actions.js            thin server actions
src/features/profile/components/{profile-header,profile-nav,profile-section,section-personal,section-contact,section-languages,section-verification}.jsx
src/features/profile/pages/profile-page.js                 + route src/app/(portal)/(hr)/hr/employees/[id]/profile/{page,loading}.js
```
Modified: `src/features/hr-master/services/hrMasterService.js` (+ `listActive`), `src/constants/permission-catalogue.js`, `database/seed.js` (only if rights need seeding beyond the migration), the employee edit page (a "Profile" link), tests.

---

### Task 1: Migration 0048 — tables and rights

**Files:** Create `database/migrations/0048_create_person_profiles.sql`; Modify `src/constants/permission-catalogue.js` (`HR.PROFILE.ACCESS|VIEW|EDIT` + menu entry "Employee profile"); Test `src/features/profile/integration/profile-schema.test.js`.

**Interfaces — Produces (tables):**
- `person_profiles(person_id PK FK persons, date_of_birth DATE NULL, gender ENUM('MALE','FEMALE','OTHER') NULL, marital_status ENUM('SINGLE','MARRIED','WIDOWED','DIVORCED','SEPARATED') NULL, spouse_or_guardian VARCHAR(150) NULL, blood_group_id, religion_id, nationality_id (all NULL FK to the Wave 1 master tables), phone VARCHAR(20) NULL, notice_period_days SMALLINT UNSIGNED NULL, remarks VARCHAR(500) NULL, created_at, updated_at DATETIME(3) ON UPDATE, created_by, updated_by)`.
- `person_addresses(id, person_id FK, kind ENUM('PERMANENT','PRESENT'), line1 VARCHAR(150), line2 VARCHAR(150) NULL, pincode VARCHAR(10) NULL, state_id, district_id, locality_id (NULL FKs to the masters), audit columns)`; `UNIQUE (person_id, kind)`.
- `person_languages(id, person_id FK, language_code VARCHAR(20), other_name VARCHAR(60) NULL, can_read, can_write, can_speak TINYINT(1), audit columns)`; `UNIQUE (person_id, language_code)`; `language_code` is one of `MALAYALAM, HINDI, ENGLISH, TAMIL, ARABIC, OTHER` (CHECK).
- `person_verifications(person_id PK FK, required TINYINT(1), status ENUM('PENDING','VERIFIED','FAILED') NULL, remarks VARCHAR(500) NULL, second_level_required TINYINT(1), second_level_status ENUM('PENDING','VERIFIED','FAILED') NULL, second_level_remarks VARCHAR(500) NULL, audit columns)`.
- `person_profile_sections(person_id FK, section ENUM('PERSONAL','CONTACT','LANGUAGES','VERIFICATION'), updated_at DATETIME(3) NOT NULL, updated_by BIGINT UNSIGNED NULL, PRIMARY KEY (person_id, section))` — the optimistic-lock tokens (see Global Constraints); the Plan 2-4 list sections use per-row tokens and do not need it.
- Rights `HR.PROFILE.ACCESS`, `HR.PROFILE.VIEW`, `HR.PROFILE.EDIT` in the migration (`INSERT IGNORE permissions` + `role_permissions` for `SUPER_ADMIN`, `ADMIN`) **and** the catalogue.
- Find the real master table names first (`database/migrations/0042_create_hr_lookup_masters.sql`: `blood_groups`, `religions`, `nationalities`, `states`, `districts`, `localities`) and name the FKs `fk_<table>_<column>`.

- [x] **Step 1: Write the integration test (do not run):** every table and column exists; a second `PERMANENT` address for a person fails with `ER_DUP_ENTRY`; a language `'KLINGON'` fails the CHECK; a profile row for a non-existent person fails the FK; `date_of_birth` accepts NULL; `ADMIN` holds the three rights and `VIEWER` none.
- [x] **Step 2: Write the migration and the catalogue change** (header comment per `migration-standard.md`; copy the layout of `0043`).
- [ ] **Step 3: GATE — show the migration to the user and wait.** Then tell them `npm run db:migrate && npm run db:seed` (not run by me). `npm run lint`.

---

### Task 2: Access, scope and master options

**Files:** Create `src/features/profile/services/profileAccess.js`, `src/features/profile/repositories/profileRepository.js` (scope + person queries only in this task); Modify `src/features/hr-master/services/hrMasterService.js` (+ `listActive`); Test `src/features/profile/test/profile-access.test.js`, `src/features/hr-master/test/hr-master-list-active.test.js`, `src/features/profile/integration/profile-scope.test.js`.

**Interfaces — Produces:**
- `profileRepository.getPerson(personId, conn = db): { id, campus_id, full_name, mobile_no, email } | null`, `getPersonIdOfEmployee(employeeId, conn = db): { person_id, campus_id } | null` (no authorization: it only maps the route's employee id to its person; the page then authorizes through `profileAccess`) and `getCurrentTerm(personId, conn = db): { employee_id, employee_no, emp_id, status, organization_id, organization_name, department_id, department_name, designation_id, designation_name, term_start, term_end } | null` (names are included for the header) — the ACTIVE term, else the most recent (`ORDER BY (status='ACTIVE') DESC, term_start DESC, id DESC LIMIT 1`) with the open assignment's department/designation (`LEFT JOIN` the latest open `employment_assignments`).
- `profileAccess.requireProfileAccess(actor, personId, right, conn = undefined): Promise<{ person, term, canEdit }>` — `requireScope(actor, right)`; person must exist in `actor.activeCampusId` (else `AppError("Person not found.", { code: "PERSON_NOT_FOUND", status: 404 })`); if `scope.all` → allowed; otherwise a term must exist and `scopeAllows(scope, { organizationId, departmentId }, actor)` else `errors.forbidden()`; `canEdit` = `holdsAnywhere`-style check that the actor also holds `HR.PROFILE.EDIT` for that record (resolve with `resolveScope(actor, "HR.PROFILE.EDIT")` + `scopeAllows`).
- `hrMasterService.listActive(actor, key): Promise<{ id, name, parentId }[]>` — **no right check** (the calling screen authorized its user; same contract as `employmentCategoryService.listActiveByStages`), active rows of the campus, bounded.

- [x] **Step 1: Write tests (do not run):** `profile-access` (mocked repo): campus-wide user allowed for any person incl. no-employment; scoped to organization A allowed for a person whose term is in A, **forbidden for B** (Review Focus 1), forbidden for a person with no term, 404 for another campus, `canEdit` false with VIEW only; `authorizationCases` for the right itself; `hrMasterService.listActive` returns only active rows, needs no right, is campus-bound; integration — a real person moved between two organizations (two terms): scope follows the ACTIVE term, a LEFT person follows the last term.
- [x] **Step 2: Implement.**
- [x] **Step 3: Verify** `npm run lint`; hand the user `npx vitest run src/features/profile src/features/hr-master`.

---

### Task 3: Profile service — four sections

**Files:** Create `src/features/profile/validations/profile-validation.js`, `src/features/profile/lib/profile-constants.js`, `src/features/profile/services/profileService.js`; extend `profileRepository.js` (section SQL); Test `src/features/profile/test/profile-{validation,service}.test.js`, `src/features/profile/integration/profile-repository.test.js`.

**Interfaces — Produces:**
- `profileService.get(actor, personId)` (right `HR.PROFILE.VIEW`) → `{ person, term, canEdit, personal, contact, languages, verification }`; every section carries `updatedAt` (the token from `person_profile_sections`, ISO ms string, or `null` when the section was never saved).
- `savePersonal(actor, personId, input)` — `{ dateOfBirth, gender, maritalStatus, spouseOrGuardian, bloodGroupId, religionId, nationalityId, noticePeriodDays, remarks, expectedUpdatedAt }`; `saveContact(actor, personId, input)` — `{ mobileNo, email, phone, permanent: { line1, line2, pincode, stateId, districtId, localityId } | null, present: {…} | null, sameAsPermanent: boolean, expectedUpdatedAt }` (mobile/email are written to `persons`, addresses to `person_addresses`; `sameAsPermanent` copies the permanent address to present on the server); `saveLanguages(actor, personId, input)` — `{ languages: [{ code, otherName, canRead, canWrite, canSpeak }], expectedUpdatedAt }` (replaces the set; rows with all three flags false are dropped); `saveVerification(actor, personId, input)`. Each needs `HR.PROFILE.EDIT` in scope, runs in `withTransaction`, checks `expectedUpdatedAt`, writes one `UPDATE`/`CREATE` audit row (`entityType` `person_profiles` / `person_addresses` / `person_languages` / `person_verifications`) with **changed field names and old/new values** (these are not sensitive; mobile and e-mail values **are** personal data: audit names the fields only, not the values).
- Validation (zod, plain messages): date of birth a real date, not in the future, not before 1900; gender/marital enums; names ≤ 150; `noticePeriodDays` integer 0–365; `remarks` ≤ 500; mobile `^\+?[0-9 ]{7,20}$`; e-mail valid ≤ 190; pincode `^[0-9]{6}$` (India) or blank; language codes from `LANGUAGE_CODES`; `OTHER` needs `otherName`.
- Master checks: each master id (blood group, religion, nationality, state, district, locality) must be an **active** row of the campus **unless it equals the value already stored** (Review Focus 5); a district must belong to the chosen state and a locality to the chosen district (parent link from the masters).

- [x] **Step 1: Write tests (do not run):** validation boundaries from Review Focus 4 (0 and 365 accepted, −1 and 366 refused; a 6-digit pincode accepted, `"6820a1"` refused; DOB `1899-12-31` and tomorrow refused; `OTHER` without a name refused); service with mocks — `authorizationCases` for `get` (VIEW) and each save (EDIT, scoped: allowed scope vs other organization refused — Review Focus 1/3); stale `expectedUpdatedAt` → conflict and **no audit row** (Review Focus 2); first save inserts; a duplicate-key race → conflict; audit rows list field names, never mobile/e-mail values; a deactivated stored master value saves unchanged, a different inactive one is refused (Review Focus 5); `sameAsPermanent` copies; languages with all flags false are dropped; integration — real SQL round trip per section, the optimistic lock with two connections, address `UNIQUE` per kind.
- [x] **Step 2: Implement** the repository SQL (named columns, `conn = db` last), the schemas and the service.
- [x] **Step 3: Verify** `npm run lint`; hand the user `npx vitest run src/features/profile` and `npm run test:integration`.

---

### Task 4: The profile page and its sections

**Files:** Create `src/features/profile/actions/profile-actions.js` (`savePersonalAction`, `saveContactAction`, `saveLanguagesAction`, `saveVerificationAction` — each `runAction` → service, revalidate `/hr/employees/${personId}/profile`), `src/features/profile/components/{profile-header,profile-nav,profile-section,section-personal,section-contact,section-languages,section-verification}.jsx`, `src/features/profile/pages/profile-page.js`, route `src/app/(portal)/(hr)/hr/employees/[id]/profile/{page,loading}.js`; Modify the employee edit page (a "Profile" button next to the existing header, shown with `HR.PROFILE.ACCESS`); Test `src/features/profile/test/{profile-section,section-personal,section-contact,section-languages,profile-nav}.test.jsx`, `e2e/profile.spec.js`.

**Interfaces — Produces:**
- Route param is the **employee (term) id** like the existing pages; the page resolves its `person_id` through `employeeService`/repository and then uses `profileService.get`. A person-level URL is not exposed.
- `ProfileSection` (client): props `{ id, title, description, readOnly, dirty, saving, savedAt, onSubmit, children }` — a shadcn `Card` with the title, the section's fields, a **Save** button (absent when `readOnly`), a "Saved ✓" tick for a few seconds, an `aria-live` status, and a `beforeunload`/in-page warning while `dirty`; **later plans reuse it unchanged**.
- `ProfileHeader` (server component): photo placeholder (an `Avatar` with initials; the real photo arrives in Plan 4), full name, Emp ID / Emp No, designation, department, organization, status chips (probation state from `probationService` if the viewer holds `HR.PROBATION.VIEW`, term end), and a **completeness chip** (informational: counts filled key fields — date of birth, gender, mobile, a permanent address, a blood group — as "Profile 3 of 5").
- `ProfileNav`: a sticky list on `lg` (anchor links to `#personal`, `#contact`, `#languages`, `#verification`, plus placeholders added by later plans via a `sections` array) and a shadcn `Select` on small screens; the active section follows scroll (`IntersectionObserver`).
- Each section component: React Hook Form + zod resolver (the Task 3 schemas), shadcn `Field`s, masters via `hrMasterService.listActive` loaded server-side and passed as props (no master right needed by the user), `expectedUpdatedAt` kept in the form and replaced by the value the save returns; a stale-save error is shown inline with a **Reload** button; `readOnly` disables every field and removes Save.

- [x] **Step 1: Write tests (do not run):** `ProfileSection` — Save absent when `readOnly`, tick after success, warning while dirty; `section-personal` — blank form submits only entered fields, errors via `FieldError`, sends `expectedUpdatedAt`, shows the server's conflict message with Reload, read-only mode; `section-contact` — "same as permanent" disables and copies the present address, a bad pincode shows the schema message, selecting a state filters districts; `section-languages` — toggling rows, `OTHER` shows the name field; `profile-nav` — links and the small-screen select; e2e (`e2e/profile.spec.js`, copy `e2e/employees.spec.js` setup) — open an employee's profile from the employee page, fill Personal and Save (tick shown, value persists after reload, audit row exists), a stale save from a second browser context is refused, a viewer sees the page without Save buttons, a user scoped to another organization is refused (the page shows the standard forbidden state).
- [x] **Step 2: Implement** (server component page loads `profileService.get` + the master options once; section components own their own save).
- [x] **Step 3: Verify** `npm run lint` and `NODE_ENV=production npx next build --webpack`; hand the user the vitest and e2e commands.

---

### Task 5: Close-out

- [x] **Step 1:** `Version.MD` entry under `[Unreleased]` (feat(hr): employee profile — header, navigation, Personal / Contact and addresses / Languages / Verification sections each with its own Save, optimistic-lock protection, scope by the person's current organization; rights `HR.PROFILE.*`; migration `0048`) and `doc/plan/phase-1-platform-foundation.md` (one line under M6; pending: owner review/apply of `0048`, test runs, Plans 2-4).
- [x] **Step 2:** tick this plan's boxes; `npm run lint` and `NODE_ENV=production npx next build --webpack` pass; hand the user `npm test`, `npm run test:integration`, `npx playwright test e2e/profile.spec.js`.
- [x] **Step 3:** Ask for an independent review of the whole change (`/code-review`) before the next profile plan starts.
