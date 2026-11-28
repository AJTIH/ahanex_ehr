# Employee Profile 2 — Relatives, Qualifications, Registrations, Experience Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> **Repo overrides (CLAUDE.md beat the generic workflow):** the user commits manually, so there are **no `git add` / `git commit` steps**. Tests are **written but not run** until the user approves; every "run" step says which command to hand to the user. The gates you run yourself are `npm run lint` and `NODE_ENV=production npx next build --webpack`. **Migrations are written but never applied by you**; show each to the user and wait. Plans live in `doc/plan/`. Do **not** use python (not installed): edit files with the Edit tool or node.

**Goal:** Four repeating-row sections on the profile page — **Relatives (hospital patients), Qualifications, Registrations, Experience** — each a compact table with an add/edit dialog and a deactivate action, built on Plan 1's access, scope, audit and optimistic-lock foundation.

**Architecture:** One typed table per section keyed by `person_id`; one owner service per section family; a shared client component `ProfileListSection` (table + dialog) so the four sections differ only in their fields. Removing an item is `is_active = 0` with old and new values in the audit row (no separate history rows). Each row carries its own `updated_at` for the optimistic lock.

**Tech Stack:** Next.js 16 App Router (JavaScript), React 19, shadcn/ui, zod, React Hook Form, `mysql2/promise`, vitest (+jsdom), Playwright. **No new npm package.**

**Spec:** [`design-employee-profile.md`](./design-employee-profile.md) (approved 2026-11-22). **Prerequisite:** Plan 1 ([`plan-profile-1-foundation.md`](./plan-profile-1-foundation.md)) is built and migration `0048` applied. It provides `profileAccess.requireProfileAccess(actor, personId, right)`, `profileRepository`, `ProfileSection`, `ProfileNav` (with a `sections` array), `hrMasterService.listActive(actor, key)`, the optimistic-lock conflict message and the page route.

## Global Constraints

- Everything in Plan 1's Global Constraints applies unchanged: server-side authorization with the **person's current-term scope**, rights `HR.PROFILE.VIEW` / `HR.PROFILE.EDIT`, audit in the same transaction, optimistic lock per row (`expectedUpdatedAt`), master values active-or-unchanged, strict shadcn UI, no sensitive data in audit/logs, bounded lists.
- **Relatives are hospital patients:** `mrd_number` is **required**; it is entered by HR, never looked up live in the hospital system (rule 14); `mrd_verified` is stored as 0 and nothing sets it in this plan. `date_of_birth` is optional and age is **derived** in the screen; `approx_age` (0–120) holds the age of a person whose date of birth is unknown. The same MRD number may appear on two employees' relatives (two employees can share a relative) but not twice on one person (`UNIQUE (person_id, mrd_number)`).
- **Registrations** (doctors, nurses): `registration_no` required; `valid_until` and `renewal_valid_until` optional dates, not before 1950; a registration whose `valid_until` is before today is shown as "Expired" (display only; alerts are a later slice).
- **Experience:** `from_on` ≤ `to_on` (or `to_on` empty for "present"); `is_own_hospital` is a plain flag; **no previous salary** (owner decision). `total_years` is derived from the dates when both exist.
- Qualifications: education level → course → specialization chain from the masters (a course belongs to a level; a specialization to a course, as the masters define), board and university optional; `year` 1950..current year + 1.
- Per person at most 100 active rows per section (a bound, with a plain message).

## Review Focus

1. **Duplicates and cross-person leaks:** the same MRD number twice on one person is refused with a message naming no personal data; editing or deactivating a row of **another person's** profile (a forged `id`) is refused even when the actor may edit their own. → Tasks 2-4.
2. **Two people editing one row:** the second save is refused (row-level lock) and nothing is written. → Tasks 2-4.
3. **Dates that make no sense:** experience ending before it starts, a registration valid-until before 1950, a qualification year in the far future, an age of 200. → Tasks 2-4.
4. **A deactivated master value** on an existing row still shows and saves unchanged; a new inactive choice is refused. → Tasks 3-4.
5. **View without edit:** the table shows, but Add / Edit / Remove are absent and the server refuses forged calls. → Task 5.

## File Structure

```
database/migrations/0049_create_person_lists.sql          person_relatives, person_qualifications, person_registrations, person_experience
src/features/profile/repositories/{relativeRepository,qualificationRepository,experienceRepository}.js
src/features/profile/services/{relativeService,qualificationService,experienceService}.js
src/features/profile/validations/list-validation.js
src/features/profile/actions/list-actions.js
src/features/profile/components/{profile-list-section,section-relatives,section-qualifications,section-registrations,section-experience}.jsx
```
Modified: `profileService.get` (also returns the four lists), `profile-page.js`, `profile-nav.jsx` (sections), tests, `e2e/profile.spec.js`.

---

### Task 1: Migration 0049 — the four list tables

**Files:** Create `database/migrations/0049_create_person_lists.sql`; Test `src/features/profile/integration/profile-lists-schema.test.js`.

**Interfaces — Produces (tables, all with `id` PK, `person_id` FK, `is_active TINYINT(1) DEFAULT 1`, `created_at`, `updated_at DATETIME(3) ON UPDATE`, `created_by`, `updated_by`):**
- `person_relatives(relation VARCHAR(40), name VARCHAR(150), sex ENUM('MALE','FEMALE','OTHER') NULL, date_of_birth DATE NULL, approx_age TINYINT UNSIGNED NULL, mobile VARCHAR(20) NULL, address VARCHAR(300) NULL, mrd_number VARCHAR(30), mrd_verified TINYINT(1) DEFAULT 0)`; `UNIQUE (person_id, mrd_number)`; CHECK `approx_age <= 120`.
- `person_qualifications(education_level_id, course_id, specialization_id NULL, board_id NULL, university_id NULL, year SMALLINT UNSIGNED NULL, mark_or_grade VARCHAR(40) NULL, pass_fail ENUM('PASS','FAIL') NULL)` (FKs to the Wave 1 masters; level and course required).
- `person_registrations(registration_council_id, registration_no VARCHAR(60), valid_until DATE NULL, renewal_challan_no VARCHAR(60) NULL, renewal_valid_until DATE NULL)`; `UNIQUE (person_id, registration_council_id, registration_no)`.
- `person_experience(institution VARCHAR(150), is_own_hospital TINYINT(1) DEFAULT 0, designation VARCHAR(150) NULL, from_on DATE NULL, to_on DATE NULL, total_years DECIMAL(4,1) NULL)`; CHECK `to_on IS NULL OR from_on IS NULL OR from_on <= to_on`.
- No new rights (Plan 1's `HR.PROFILE.*`). Use the real master table names from migration `0042`.

- [x] **Step 1: Write the integration test (do not run):** the tables exist; a duplicate `(person_id, mrd_number)` fails with `ER_DUP_ENTRY` while the same MRD on another person succeeds; `approx_age = 121` fails; experience `from_on > to_on` fails; a duplicate registration for one person and council fails; FKs reject a non-existent master id.
- [x] **Step 2: Write the migration** (header comment per the standard).
- [ ] **Step 3: GATE — show the migration to the user and wait.** Then `npm run db:migrate` (not run by me). `npm run lint`.

---

### Task 2: Relatives

**Files:** Create `relativeRepository.js`, `relativeService.js`, `list-validation.js` (relative part), extend `list-actions.js`; Test `test/relative-{validation,service}.test.js`, `integration/relative-repository.test.js`.

**Interfaces — Produces:** `relativeService.list(actor, personId)` (VIEW; active **and** inactive rows when `includeInactive`, default active only, bounded 100); `add(actor, personId, input)`, `update(actor, personId, id, input)`, `deactivate(actor, personId, id, { expectedUpdatedAt })`, `reactivate(...)` — EDIT in scope; the row must belong to `personId` (else 404, Review Focus 1); `update` carries `expectedUpdatedAt`. Input: `{ relation, name, sex, dateOfBirth, approxAge, mobile, address, mrdNumber }`; MRD `^[A-Za-z0-9/-]{3,30}$` normalised upper-case; a duplicate → `errors.conflict("This MRD number is already listed for this person.")` (map `ER_DUP_ENTRY`); audit `entityType: "person_relatives"` with the **row id and the names of the changed fields only** — never the MRD number, name, mobile or address (they are personal data).

- [x] **Step 1: Write tests (do not run):** validation (MRD required and format, DOB not future and not before 1900, `approxAge` 0 and 120 accepted, 121 refused, one of DOB/approxAge allowed or neither); service with `authorizationCases` (VIEW/EDIT, scoped, other-organization refused), a forged `id` of another person refused, stale `expectedUpdatedAt` refused with no audit, duplicate MRD → conflict, the 101st active row refused, audit never contains the name/MRD/mobile; integration — round trip, duplicate key, deactivate/reactivate.
- [x] **Step 2: Implement.**
- [x] **Step 3: Verify** `npm run lint`; hand the user `npx vitest run src/features/profile`.

---

### Task 3: Qualifications and registrations

**Files:** Create `qualificationRepository.js`, `qualificationService.js`; extend `list-validation.js`, `list-actions.js`; Test `test/qualification-{validation,service}.test.js`, `integration/qualification-repository.test.js`.

**Interfaces — Produces:** `qualificationService.listQualifications/addQualification/updateQualification/deactivateQualification` and `listRegistrations/addRegistration/updateRegistration/deactivateRegistration` with the same contract as Task 2 (person-bound rows, EDIT in scope, row-level `expectedUpdatedAt`, 100-row bound). Qualification input `{ educationLevelId, courseId, specializationId, boardId, universityId, year, markOrGrade, passFail }`; the chain is checked against the masters (the course belongs to the level, the specialization to the course); master ids active-or-unchanged (Review Focus 4). Registration input `{ registrationCouncilId, registrationNo, validUntil, renewalChallanNo, renewalValidUntil }`; duplicate → conflict. Audit `person_qualifications` / `person_registrations` with field names and the row id (registration numbers are identifiers, **not** audited as values).

- [x] **Step 1: Write tests (do not run):** validation (year 1950 and the current year + 1 accepted, 1949 and +2 refused; `validUntil` 1949 refused; blank optional fields); the level → course → specialization chain refused when mismatched; service `authorizationCases`, forged person id, stale save, duplicate registration, deactivated stored master value saves unchanged while a different inactive one is refused; integration round trip.
- [x] **Step 2: Implement.**
- [x] **Step 3: Verify** `npm run lint`; vitest command to the user.

---

### Task 4: Experience

**Files:** Create `experienceRepository.js`, `experienceService.js`; extend validation and actions; Test `test/experience-{validation,service}.test.js`, `integration/experience-repository.test.js`.

**Interfaces — Produces:** `experienceService.list/add/update/deactivate` (same contract). Input `{ institution, isOwnHospital, designation, fromOn, toOn, }`; `fromOn ≤ toOn` (Review Focus 3); `totalYears` computed on the server to one decimal from the two dates (not accepted from the client); both dates optional; a "present" row has no `toOn`. No salary field anywhere (owner decision) — a test asserts the schema drops an unknown `salary` key.

- [x] **Step 1: Write tests (do not run):** validation (`fromOn` after `toOn` refused; equal accepted; `totalYears` for 2020-01-01..2021-07-01 = 1.5; an unknown `salary` field is dropped); service `authorizationCases`, forged person id, stale save, bound; integration round trip.
- [x] **Step 2: Implement.**
- [x] **Step 3: Verify** `npm run lint`; vitest command to the user.

---

### Task 5: The four sections on the page

**Files:** Create `components/{profile-list-section,section-relatives,section-qualifications,section-registrations,section-experience}.jsx`; Modify `profileService.get` / `profile-page.js` (load the four lists and the master options), `profile-nav.jsx` (add the four anchors); Test `test/{profile-list-section,section-relatives,section-qualifications}.test.jsx`, extend `e2e/profile.spec.js`.

**Interfaces — Produces:** `ProfileListSection` (client): props `{ id, title, description, rows, columns, readOnly, emptyMessage, renderForm, onAdd, onUpdate, onDeactivate, canIncludeInactive }` — a shadcn `Card` with a compact `Table`, an **Add** button, row actions (Edit, Remove) hidden when `readOnly`, a shadcn `Dialog` that renders `renderForm` (React Hook Form + zod, `Field`s), a confirm step for Remove (shadcn `AlertDialog`), a "Show removed" `Switch`, `notifySaved`/`notifyError`, loading overlay, and the stale-row message with a Reload button. Each row keeps its `updatedAt`. Registrations show an "Expired" `Badge` (theme token `destructive`) when `validUntil` < today (campus day, Asia/Kolkata). Relatives show derived age and a "Not verified" `Badge`.

- [x] **Step 1: Write tests (do not run):** list section — Add/Edit/Remove absent when `readOnly` (Review Focus 5), an empty message, the dialog validates with `FieldError`, a stale-row conflict shows Reload, Remove asks for confirmation; relatives — derived age from DOB, MRD required message; qualifications — choosing a level filters courses; e2e — add a relative (MRD), a qualification and a registration with a past expiry (badge "Expired"), edit one, remove one and see it under "Show removed", a viewer has no Add, a second browser context's stale edit is refused.
- [x] **Step 2: Implement.**
- [x] **Step 3: Verify** `npm run lint` and `NODE_ENV=production npx next build --webpack`; hand the user the vitest and e2e commands.

---

### Task 6: Close-out

- [x] **Step 1:** `Version.MD` (feat(hr): employee profile lists — Relatives (hospital patients, MRD number), Qualifications, Registrations with expiry badge, Experience; migration `0049`) and the Phase 1 checklist line; pending items (migration gate, tests not run).
- [x] **Step 2:** tick this plan's boxes; lint and build pass; hand the user `npm test`, `npm run test:integration`, `npx playwright test e2e/profile.spec.js`.
- [ ] **Step 3:** ask for an independent review (`/code-review`) before Plan 3.
