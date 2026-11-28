# HRM Profile Import (Personal, Contact, Languages) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> **Repo overrides (CLAUDE.md beat the generic workflow):** the user commits manually, so there are **no `git add` / `git commit` steps**. Tests are written, and run only when the user says so. Gates you run yourself: `npm run lint`, `NODE_ENV=production npm run build`. `--apply` of any load script runs only after its dry run was shown and approved. No schema change in this slice: anything that needs one goes back to the owner.

**Goal:** Fill `person_profiles`, `person_addresses` and `person_languages` for the persons already imported, from `hrm_emp_master` and `hrm_emp_languages_known`, with a reviewed, repeatable, reconcilable import.

**Architecture:** Read-only extraction of `medi_hrm` -> one plan per legacy employee (pure module) -> `private/` review files -> a loader that resolves the person through `employments.emp_id`, merges rehired people, maps master ids through `legacy_id`, and writes one transaction per person. Same shape as `extract-employees` / `load-employees`.

**Tech Stack:** Node >= 24 scripts (`mysql2`, no new package), existing `hr-master` CSV / SQL-guard modules, `cleanDay` from `employee-queries.js`, vitest.

**Spec:** [`design-hrm-profile-import-personal.md`](./design-hrm-profile-import-personal.md). Pattern to copy: `scripts/hr-import/extract-employees.mjs`, `scripts/hr-import/load-employees.mjs`, `scripts/hr-import/verify-employees.mjs`.

## Global Constraints

- Source is production: `SELECT` only through `assertSelectOnly`, `SET SESSION TRANSACTION READ ONLY`, `LEGACY_DB_*` from `.env`, never printed.
- Personal data only in `database/ops/hr-import/private/` (git-ignored; scripts refuse to run otherwise). Console = counts only. One audit event per run with counts, never values.
- One transaction per person; a failure is reported and the run continues; a second run finishes the rest. Default is a dry run.
- A person is found through `employments.emp_id` (= legacy `em_id`). A row with `updated_by IS NOT NULL` is never overwritten.
- Nothing invented: marital status, nationality, spouse/guardian, notice period and remarks stay empty. No lists, no statutory, bank or salary data. Legacy numbers, persons, employments and terms are never touched.
- Gender: legacy `1` = MALE, `2` = FEMALE (confirmed by the salutation cross-check); any other value -> empty + exception.
- Master ids come from the CHAMS tables' own `legacy_id` column (`religions`, `blood_groups`, `localities`); district and state come from the locality (`localities.district_id`, `districts.state_id`).

## Review Focus

1. **Run twice / dies halfway:** nobody half-loaded, nothing duplicated; `in = loaded + skipped + rejected`. -> Task 3.
2. **Person edited in the app after the first load:** its rows are skipped, never overwritten. -> Task 3.
3. **Rehired person with two legacy employments whose data differ:** the most recent wins (`update_date`, then higher `em_id`), the difference is listed. -> Task 2.
4. **Messy source values:** unknown gender code, malformed PIN (not 6 digits), empty `line1`, a master id with no CHAMS row, a date of birth in the future or before 1900, phone longer than 20 characters. Each becomes an exception, the person still loads what is valid. -> Task 1.
5. **Contradictions:** salutation says male, code says female (about 58): the code wins, the person goes to the exceptions file. -> Task 1.

## File Structure

```
src/features/profile/import/profile-queries.js     fixed SELECTs (master + languages)
src/features/profile/import/profile-plan.js        pure: planProfile, mergePlansForPerson, buildProfileWrites
scripts/hr-import/extract-profiles.mjs             read-only extract -> private/ files
scripts/hr-import/load-profiles.mjs                plans -> CHAMS (dry-run | apply | --em-id | --limit)
scripts/hr-import/verify-profiles.mjs              source vs CHAMS counts, read-only
src/features/profile/test/profile-plan.test.js
src/features/profile/integration/profile-import.test.js
doc/plan/runbook-hrm-profile-import.md             commands, rehearsal, rollback
```

---

### Task 1: Queries and the per-person plan (pure)

**Files:** Create `src/features/profile/import/profile-queries.js`, `src/features/profile/import/profile-plan.js`; Test `src/features/profile/test/profile-plan.test.js`.

**Interfaces — Produces:**
- `PROFILE_MASTER_SQL`, `PROFILE_LANGUAGES_SQL` (strings): the first selects from `hrm_emp_master` `em_id, em_salutation, em_gender, em_dob, em_phone, hrm_religion, blood_slno, addressPermnt1, addressPermnt2, hrm_pin1, em_region, addressPresent1, addressPresent2, hrm_pin2, hrm_region2, update_date` (dates through the `D()` clean helper used in `employee-queries.js`, so `0000-00-00` arrives as NULL); the second selects `em_id` and the 15 `<language>_<read|write|speak>` columns from `hrm_emp_languages_known`. Both pass `assertSelectOnly`.
- `planProfile(row: object, salutationGender: Map<number,"M"|"F"|"C">, today: string): { emId: number, updatedAt: string|null, profile: { dateOfBirth, gender, religionLegacyId, bloodLegacyId, phone }, addresses: { kind: "PERMANENT"|"PRESENT", line1, line2, pincode, localityLegacyId }[], issues: { code: string, field?: string }[] }` — `gender` 1 -> `"MALE"`, 2 -> `"FEMALE"`, else null + issue `unknown_gender`; salutation gender `M`/`F` that disagrees with the code -> issue `gender_salutation_mismatch` (the code still wins); date of birth null, before 1900-01-01 or after `today` -> null + `bad_dob`; phone trimmed, null when empty, null + `bad_phone` when longer than 20 characters; address lines trimmed, `line1`/`line2` cut to 150, an address with empty `line1` is omitted + `empty_address_<kind>`; a PIN that is not exactly 6 digits -> `pincode: null` + `bad_pin_<kind>` (the address stays); a zero/empty locality id -> null.
- `planLanguages(row: object): { language: "MALAYALAM"|"HINDI"|"ENGLISH"|"TAMIL"|"ARABIC", canRead: boolean, canWrite: boolean, canSpeak: boolean }[]` — only languages with at least one flag set.

- [ ] **Step 1: Write `profile-plan.test.js` (do not run):** one test per rule above with the exact values: gender 1/2/3; salutation `F` with gender 1 -> `gender_salutation_mismatch` and gender stays `MALE`; DOB `1899-12-31`, a future date, null; phone of 21 characters; PIN `"68255"`, `"6825551"`, `"682555"`; empty `line1` omits only that address; identical permanent and present addresses yield two entries; language row with only `hindi_speak = 1` yields exactly one entry `{HINDI, canRead:false, canWrite:false, canSpeak:true}`; an all-zero row yields `[]`; both SQL constants pass `assertSelectOnly`.
- [ ] **Step 2: Implement** `profile-queries.js` and `profile-plan.js` as specified. No I/O in `profile-plan.js`.
- [ ] **Step 3: Verify** `npm run lint`.

---

### Task 2: Merge rehired people and build the writes (pure)

**Files:** Modify `src/features/profile/import/profile-plan.js`; Test `src/features/profile/test/profile-plan.test.js`.

**Interfaces — Consumes:** `planProfile`, `planLanguages` (Task 1). **Produces:**
- `mergePlansForPerson(plans: { emId, updatedAt, profile, addresses, languages, issues }[]): { profile, addresses, languages, issues, conflicts: { field: string, emIds: number[] }[] }` — the most recent plan wins (`updatedAt` descending, then `emId` descending); a field the winner has empty is filled from the next most recent; every field where two plans hold different non-empty values is listed in `conflicts` (field name and em_ids only, never values).
- `buildProfileWrites(merged, maps: { religionIdByLegacy: Map, bloodIdByLegacy: Map, localityByLegacy: Map<number,{id,districtId,stateId}> }): { profile: {...columns of person_profiles}, addresses: {...columns of person_addresses}[], languages: {...columns of person_languages}[], issues }` — legacy ids replaced by CHAMS ids; a legacy master id with no CHAMS row -> null + issue `unmapped_religion` / `unmapped_blood_group` / `unmapped_locality_<kind>`; `district_id`/`state_id` from the locality map; `language_code` is the upper-case language name.

- [ ] **Step 1: Add tests (do not run):** two plans for one person, newer has a different DOB -> newer wins and `conflicts` holds `{ field: "dateOfBirth", emIds: [..] }`; newer has an empty phone, older has one -> older fills it with no conflict; equal `updatedAt` -> higher `emId` wins; a locality legacy id missing from the map -> null id + `unmapped_locality_PERMANENT`; a known locality supplies district and state ids; languages of two plans are OR-merged per language (79 people have several rows).
- [ ] **Step 2: Implement** both functions.
- [ ] **Step 3: Verify** `npm run lint`.

---

### Task 3: Extract and load scripts

**Files:** Create `scripts/hr-import/extract-profiles.mjs`, `scripts/hr-import/load-profiles.mjs`; Test `src/features/profile/integration/profile-import.test.js`.

**Interfaces — Consumes:** Tasks 1-2. `extract-profiles.mjs` (legacy only; same safety header, git-ignore check, counts-only output as `extract-employees.mjs`) reads both queries plus `SELECT sa_code, sal_gender FROM hrm_salutation`, and writes to `database/ops/hr-import/private/`: `profile-plans.jsonl` (one `{ emId, updatedAt, profile, addresses, languages, issues }` per legacy employee) and `profile-exceptions.csv` (`em_id, code, field`). `load-profiles.mjs [--dry-run|--apply] [--em-id N] [--limit N] [--campus <code>] [--dir <folder>]` (CHAMS only; copy argument handling, the `--apply`-needs-explicit-flag rule and the campus resolution from `load-employees.mjs`):
1. read `profile-plans.jsonl`; map each `emId` to `person_id` through `employments.emp_id`; group by person; employees with no CHAMS person go to the report as `skipped: no_person`;
2. load the three id maps from CHAMS (`religions`, `blood_groups`, `localities` joined to `districts` for the state) by `legacy_id`;
3. per person: `mergePlansForPerson` -> `buildProfileWrites` -> one transaction that inserts what is missing and skips anything with `updated_by IS NOT NULL` (profile row, each address kind, each language) — an existing row from an earlier run of this script is left as it is; writes nothing in dry run;
4. one audit event per run (`auditService`-equivalent SQL insert as `load-employees.mjs` does) with counts only;
5. writes `profile-load-report.csv` (`em_id, person_id, result, reason`; `result` is `loaded | unchanged | skipped | rejected`) and `profile-conflicts.csv` (`person_id, field, em_ids`); prints `in = loaded + unchanged + skipped + rejected`.

- [ ] **Step 1: Write the integration test (do not run; uses the `chams_test` database like the other integration tests, not the legacy DB):** drive the loader's exported `loadProfiles(conn, plans, options)` function (export it from the script's logic module `scripts/hr-import/profile-load-core.mjs` so tests can import it): (a) a first run inserts a profile, two addresses and the right languages for a person created with an employment `emp_id`; (b) a second run reports `unchanged` and changes no row (compare `updated_at`); (c) a profile row given `updated_by = <user id>` is skipped and keeps its values; (d) a plan for an unknown `emId` is reported `skipped` without error; (e) one person whose insert fails (force a bad `bloodGroupId`) is `rejected` while the next person still loads; (f) dry run writes nothing; (g) the count identity holds; (h) the audit row holds counts and no name, date or address text.
- [ ] **Step 2: Implement** `extract-profiles.mjs`, `profile-load-core.mjs` (the testable core: `loadProfiles`) and `load-profiles.mjs` (argument parsing, connection, report files).
- [ ] **Step 3: Verify** `npm run lint`. **Do not run the scripts yet.**

---

### Task 4: Verify script, runbook and records

**Files:** Create `scripts/hr-import/verify-profiles.mjs`, `doc/plan/runbook-hrm-profile-import.md`; Modify `doc/plan/phase-1-platform-foundation.md` (checklist), `Version.MD`.

**Interfaces:** `verify-profiles.mjs` (read-only; reads `profile-plans.jsonl` and CHAMS; counts only): per section, the number of persons the plans say should have data vs the number that do (`person_profiles` with a date of birth, `person_addresses` per kind, `person_languages` rows), and the number of unexplained differences (a plan person with no CHAMS row and no `skipped` / `rejected` line in the load report). Exit code 1 when anything is unexplained.

- [ ] **Step 1:** Implement `verify-profiles.mjs`.
- [ ] **Step 2:** Write the runbook: the four commands in order (`extract-profiles`, `load-profiles --dry-run`, `load-profiles --apply`, `verify-profiles`), what each prints, how HR reads `profile-exceptions.csv` / `profile-conflicts.csv`, rehearsal on a copy first (legacy DB is a snapshot, re-extract at cutover), rollback (delete rows of persons whose profile `updated_by IS NULL` and created by the import run; the app never edits a legacy person's profile without setting `updated_by`).
- [ ] **Step 3:** Update the phase checklist and add a `Version.MD` entry (Keep a Changelog, new patch release heading in the existing format).
- [ ] **Step 4: Verify** `npm run lint` and `NODE_ENV=production npm run build`; give the user the commands to run the tests and the first extract.

## Self-review

- Spec coverage: personal, contact, languages mapping (Tasks 1-2); rehire rule and conflicts (Task 2); gender codes and contradictions (Task 1); edited-in-app rule, idempotency, audit, files (Task 3); verify and runbook (Task 4); no schema change (Global Constraints).
- Types: `planProfile` / `planLanguages` / `mergePlansForPerson` / `buildProfileWrites` / `loadProfiles` are named identically wherever used.
