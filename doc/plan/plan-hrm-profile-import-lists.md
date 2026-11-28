# HRM Profile Import (Qualifications, Registrations, Experience, Relatives) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> **Repo overrides (CLAUDE.md beat the generic workflow):** the user commits manually, so there are **no `git add` / `git commit` steps**. Tests are written, and run only when the user says so. Gates you run yourself: `npm run lint`, `NODE_ENV=production npm run build`. `--apply` runs only after its dry run was shown and approved. No schema change: anything that needs one goes back to the owner.

**Goal:** Fill `person_qualifications`, `person_registrations`, `person_experience` and `person_relatives` for the persons already imported, from `hrm_emp_qual`, `hrm_emp_exp` and `hrm_emp_family_details`.

**Architecture:** Same shape as the personal/contact/languages import (`extract-profiles`, `load-profiles`, `profile-load-core`): read-only extract -> one plan per legacy employee (pure module) -> private review files -> a loader that resolves the person through `employments.emp_id`, maps master ids through `legacy_id` plus the master imports' "merged into" aliases, and writes one transaction per person and section. A section is imported only for a person with no row in that table.

**Tech Stack:** Node >= 24 scripts (`mysql2`, no new package), existing `hr-master` CSV / SQL-guard / `dedupeKey`, `totalYears` from `src/features/profile/lib/list-rules.js`, vitest.

**Spec:** [`design-hrm-profile-import-lists.md`](./design-hrm-profile-import-lists.md). Pattern to copy: `scripts/hr-import/extract-profiles.mjs`, `load-profiles.mjs`, `profile-load-core.mjs`, `verify-profiles.mjs` and `src/features/profile/import/profile-plan.js`.

## Global Constraints

- Source is production: `SELECT` only through `assertSelectOnly`, `SET SESSION TRANSACTION READ ONLY`, `LEGACY_DB_*` from `.env`, never printed.
- Personal data only in `database/ops/hr-import/private/` (git-ignored; scripts refuse to run otherwise). Console = counts only. One audit event per run and section with counts, never values.
- One transaction per person and section; default is a dry run; a failure is reported and the run continues; a second run changes nothing.
- **Idempotency rule:** a section is imported for a person only when that person has NO row in the section's table (imported or typed in the app); otherwise `skipped: has_rows`.
- At most 100 active rows per person and section; extra rows go to the exceptions file.
- Never read the legacy salary column (`em_salary`). Nothing invented beyond the design's flagged rulings.
- Masters are matched by their `legacy_id`; ids the master imports folded into another row follow `*.load-report.csv` lines `merged into N`. "SSLC (10th Standard)" (level `10th`) and "B.Sc Nursing" (level `BSc Nursing`) are looked up by name.

## Review Focus

1. **A person who already has rows in a section** (typed in the app, or imported earlier): nothing added, reported `has_rows`; a second run changes nothing. -> Task 2.
2. **Course-less qualification of another level, year 0 or out of range, mark longer than 40, a row that is only a registration:** exceptions or empty fields, the person's other rows still load. -> Task 1.
3. **A registration number with no council; the same (council, number) twice for one person:** loaded under "Other" with an exception / collapsed to one row (UNIQUE would otherwise fail the whole person). -> Task 1.
4. **Experience with reversed dates, no dates, no institution:** reversed -> both dates empty + exception; no institution -> row dropped + exception (column is required). -> Task 1.
5. **Relatives with the same MRD twice, unknown relation code, age above 120, mobile longer than 20:** first MRD kept, others in exceptions; "Relative" + exception; empty fields + exception. -> Task 1.

## File Structure

```
src/features/profile/import/list-queries.js      fixed SELECTs (qualifications+registrations, experience, relatives)
src/features/profile/import/list-plan.js         pure: planQualifications, planRegistrations, planExperience, planRelatives, mergeListPlans, buildListWrites
scripts/hr-import/extract-lists.mjs              read-only extract -> private/ files
scripts/hr-import/list-load-core.mjs             testable loader: loadLists(conn, entries, options)
scripts/hr-import/load-lists.mjs                 args, connection, master aliases, reports
scripts/hr-import/verify-lists.mjs               plans vs CHAMS counts, read-only
src/features/profile/test/list-plan.test.js
src/features/profile/integration/list-import.test.js
doc/plan/runbook-hrm-profile-import-lists.md
```

---

### Task 1: Queries and the per-person planning module (pure)

**Files:** Create `src/features/profile/import/list-queries.js`, `src/features/profile/import/list-plan.js`; Test `src/features/profile/test/list-plan.test.js`.

**Interfaces — Produces:**
- `QUALIFICATION_SQL` (selects from `hrm_emp_qual`: `em_id, em_education, em_course, em_specialization, em_univ_institute, em_board, em_year, em_mark_grade, pass_fail, em_reg_type, em_reg_no`, and `em_exp_date`, `em_chellan`, `em_chellan_exp_date` as `YYYY-MM-DD` text), `EXPERIENCE_SQL` (`hrm_emp_exp`: `em_id, em_institution, is_tmch, em_designation, em_from, em_to` as day text; **never `em_salary`**), `RELATIVE_SQL` (`hrm_emp_family_details`: `employee_id AS em_id, relation_number, mrd_number, patient_name, patient_sex, patient_age, patient_address1, patient_address2, patient_mob`), `ALL_LIST_QUERIES` (array). All pass `assertSelectOnly`.
- `planQualifications(rows: object[], thisYear: number): { qualifications: { educationLegacyId, courseLegacyId|null, specializationLegacyId|null, boardLegacyId|null, universityLegacyId|null, year|null, mark|null, passFail: "PASS"|"FAIL"|null }[], issues: {code, field}[] }` — year kept when 1950..`thisYear`, else null + `bad_year`; mark trimmed, cut to 40; `pass_fail` 0 -> PASS, 1 -> FAIL, else null; a row with no education id is dropped (`no_education`); legacy ids 0/null -> null. Course-less rows keep `courseLegacyId: null` (the loader resolves SSLC / B.Sc Nursing or reports `no_course`).
- `planRegistrations(rows: object[]): { registrations: { councilLegacyId|null, registrationNo, validUntil|null, renewalChallanNo|null, renewalValidUntil|null }[], issues }` — rows with a non-empty trimmed `em_reg_no` (cut to 60); dates through `cleanDay`; repeated (councilLegacyId, registrationNo) collapse to one row (the one with the latest `validUntil`); a missing council stays `null` here (issue `no_council`).
- `planExperience(rows: object[]): { experience: { institution, isOwnHospital, designation|null, fromOn|null, toOn|null }[], issues }` — institution trimmed to 150, empty -> row dropped + `no_institution`; `from > to` -> both null + `reversed_dates`; dates through `cleanDay`.
- `planRelatives(rows: object[]): { relatives: { relation, name, sex: "MALE"|"FEMALE"|null, approxAge|null, mobile|null, address|null, mrdNumber }[], issues }` — relation 1 Spouse, 2 Father, 3 Mother, 6 Sibling, 7 Child, else "Relative" + `unknown_relation`; name 150, mrd 30 (empty name or MRD -> dropped + `no_name` / `no_mrd`); the same MRD twice keeps the first + `duplicate_mrd`; age 0..120 else null + `bad_age`; mobile trimmed, null + `bad_mobile` when longer than 20; address `line1, line2` joined and cut to 300.
- `mergeListPlans(plans: { emId, qualifications, registrations, experience, relatives, issues }[]): same shape without emId` — concatenates the rows of several legacy employees of one person and applies the same duplicate rules across them (registrations by council+number, relatives by MRD; experience and qualifications exact duplicates collapsed).
- `buildListWrites(merged, maps: { levelByLegacy, courseByLegacy, specializationByLegacy, boardByLegacy, universityByLegacy, councilByLegacy: Map<number,number>, sslcCourseId: number|null, nursingCourseId: number|null, levelIds: { tenth: number|null, nursing: number|null }, otherCouncilId: number|null }): { qualifications: columns[], registrations: columns[], experience: columns[], relatives: columns[], issues }` — legacy ids replaced by CHAMS ids; course-less qualification: level `tenth` -> `sslcCourseId`, level `nursing` -> `nursingCourseId`, any other (or a missing master) -> dropped + `no_course`; an unknown master id on an optional field -> null + `unmapped_<field>`; a registration with no (or unknown) council -> `otherCouncilId` + `council_assumed_other` (dropped + `no_council` when there is no "Other" council); `total_years` via `totalYears(from, to)`; at most 100 rows per section, the rest dropped + `over_limit_<section>`.

- [ ] **Step 1: Write `list-plan.test.js` (do not run):** one test per rule above with the exact values (year 1949 / 2027 / 0; mark of 41 characters; `pass_fail` 0, 1, null; a registration row with no number is not a registration; two rows with the same council + number collapse; experience `from 2020-05-01 to 2019-01-01`; relation 1/2/3/6/7/9; sex M/F/other; age 121; mobile of 21 characters; MRD duplicate; `mergeListPlans` of two employees with the same MRD; `buildListWrites` for 10TH and BSC NURSING course-less rows, an unknown level, a missing council, `total_years` 2.5 for 2020-01-01..2022-07-01, the 100-row cap); all SQL constants pass `assertSelectOnly` and none contains `em_salary`.
- [ ] **Step 2: Implement** `list-queries.js` and `list-plan.js` as specified (relative imports with `.js` extension so plain Node can load them; no I/O).
- [ ] **Step 3: Verify** `npm run lint`.

---

### Task 2: Extract script and loader core

**Files:** Create `scripts/hr-import/extract-lists.mjs`, `scripts/hr-import/list-load-core.mjs`; Test `src/features/profile/integration/list-import.test.js`.

**Interfaces — Consumes:** Task 1. **Produces:**
- `extract-lists.mjs` (legacy only; same safety header, git-ignore check and counts-only output as `extract-profiles.mjs`): runs the three queries, groups rows by `em_id`, builds `{ emId, qualifications, registrations, experience, relatives, issues }` per legacy employee (people with no rows in a section simply have empty arrays) and writes `private/list-plans.jsonl` (one entry per legacy employee that has at least one row) and `private/list-exceptions.csv` (`em_id, section, code`).
- `loadLists(conn, entries, { apply, campusId, limit, sections, aliases }): { counts: { [section]: { total, loaded, skipped, rejected, rows } }, report: { em_ids, person_id, section, result, reason, rows }[] }` in `list-load-core.mjs`. Steps: person per `em_id` through `employments.emp_id` (entries with no person -> `skipped: no_person`); group by person; `mergeListPlans`; build the `maps` of `buildListWrites` from CHAMS (`education_levels`, `courses`, `specializations`, `boards`, `universities`, `registration_councils` by `legacy_id`; `aliases` fold merged ids as in `profile-load-core.mjs`; `sslcCourseId` = course "SSLC (10th Standard)" under the level named `10th`, `nursingCourseId` = "B.Sc Nursing" under `BSc Nursing`, `otherCouncilId` = council named `Other`, all matched with `dedupeKey`); for each requested section and person, in one transaction: `SELECT COUNT(*)` of the table for the person — if > 0 report `skipped: has_rows`, else insert every row (columns exactly as in migration 0049; `mrd_verified` 0, `is_active` 1, `created_by`/`updated_by` NULL) and report `loaded` with the row count; a database error rolls back that person's section and reports `rejected` with the error code only. Dry run does the same reads and writes nothing (`would load`). One audit event per section when anything loaded: `IMPORT`, entity `person_<section>`, counts only. `sections` defaults to all four, in the order qualifications, registrations, experience, relatives.

- [ ] **Step 1: Write the integration test (do not run; `chams_test`):** (a) a first run loads qualifications, registrations, experience and relatives for a person created with an employment `emp_id`; (b) a second run reports `has_rows` and changes no row; (c) a person with one app-typed relative is `has_rows` for relatives but still gets qualifications; (d) a plan for an unknown Emp ID is `skipped: no_person`; (e) one person whose insert fails (an unknown `education_level_id` forced through a bad map) is `rejected`, rolled back, and the next person still loads; (f) dry run writes nothing; (g) a course-less 10TH row takes the SSLC course, a course-less row of another level is dropped (the person's other rows load); (h) the audit rows hold counts and no names, numbers or MRDs; (i) `--sections` restricts to the named sections; (j) `aliases` fold a merged education level id.
- [ ] **Step 2: Implement** `extract-lists.mjs` and `list-load-core.mjs`.
- [ ] **Step 3: Verify** `npm run lint`. **Do not run the scripts yet.**

---

### Task 3: Load script, verify script, runbook, records

**Files:** Create `scripts/hr-import/load-lists.mjs`, `scripts/hr-import/verify-lists.mjs`, `doc/plan/runbook-hrm-profile-import-lists.md`; Modify `doc/plan/phase-1-platform-foundation.md`, `Version.MD`.

**Interfaces:** `load-lists.mjs [--dry-run|--apply] [--section qualifications|registrations|experience|relatives|all] [--em-id N] [--limit N] [--campus <code>] [--dir <folder>]` (copy argument handling, git-ignore check and campus resolution from `load-profiles.mjs`; builds `aliases` from the `*.load-report.csv` "merged into N" lines of `education-levels`, `courses`, `specializations`, `boards`, `universities`, `registration-councils`; writes `private/list-load-report.csv` and prints `in N = X loaded + Y skipped + Z rejected` per section). `verify-lists.mjs` (read-only; counts only): per section, people the plans say should have rows vs people who have rows, and unexplained differences (a person with plan rows, no CHAMS rows and no `skipped` / `rejected` / dropped-by-exception line); exit code 1 when anything is unexplained.

- [ ] **Step 1:** Implement both scripts.
- [ ] **Step 2:** Write the runbook (commands in order: `extract-lists`, `load-lists --dry-run`, `--apply` with `--section qualifications --limit 50` first, `verify-lists`; how HR reads `list-exceptions.csv` codes; the idempotency rule; rehearsal on the snapshot; rollback = delete the rows of persons whose rows all have `created_by`/`updated_by` NULL and were created by the import run, statements shown to the owner first).
- [ ] **Step 3:** Update the phase checklist (a new `[x] M6 Profile import 2 — lists` line like slice 1) and add a `Version.MD` Unreleased bullet.
- [ ] **Step 4: Verify** `npm run lint` and `NODE_ENV=production npm run build`; give the user the commands to run the tests and the first extract.

## Self-review

- Spec coverage: qualifications and registrations split (Task 1), experience and relatives rules (Task 1), idempotency rule and 100-row cap (Tasks 1-2), SSLC / B.Sc Nursing mapping and aliases (Task 2), files and scripts (Tasks 2-3), verify and runbook (Task 3), no schema change (Global Constraints).
- Names used across tasks: `planQualifications`, `planRegistrations`, `planExperience`, `planRelatives`, `mergeListPlans`, `buildListWrites`, `loadLists`, `ALL_LIST_QUERIES`.
