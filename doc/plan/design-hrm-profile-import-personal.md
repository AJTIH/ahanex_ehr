# Design: import of Personal, Contact and Languages from medi_hrm

Approved by the owner 2026-11-22 ("do it", after the proposal in chat). Slice 1 of the section imports that follow the core employee import
([`plan-hrm-employee-import.md`](./plan-hrm-employee-import.md)). Lists (family, qualifications, registrations, experience) and the sensitive
sections (statutory, bank) are later slices with their own designs.

## Intent and why
The profile screens (migrations 0048-0051) are built but empty: 4,716 persons exist (loaded from 4,899 legacy employees), 2 profiles are filled.
HR needs the old personal, contact and language data in the new profile so the platform is usable for real. `medi_hrm` stays the read-only archive.

## Goals
- Fill `person_profiles` (personal), `person_addresses` (contact) and `person_languages` for every imported person from `hrm_emp_master`
  and `hrm_emp_languages_known`.
- Reviewable and repeatable: read-only extract, dry run for review, then `--apply`. Re-running changes nothing.
- Counts reconcile (`in = loaded + skipped + rejected`); every exception goes to an HR file.

## Non-goals / anti-goals
- No lists (family, qualifications, registrations, experience), no statutory, bank, salary or other sensitive data (CLAUDE.md rule 3).
- No invented values: marital status, nationality, spouse/guardian and notice period are not in the legacy data and stay empty.
- No change to legacy numbers, persons, employments or terms. No schema change. Never write to `medi_hrm`.
- Anti-goal: overwriting something HR already edited in the app, or leaking personal data into logs, audit rows or tracked files.

## Constraints
- Source is production: SELECT only through `assertSelectOnly`, `SET SESSION TRANSACTION READ ONLY`, `LEGACY_DB_*` from `.env`.
- Output with personal data only in `database/ops/hr-import/private/` (git-ignored; the scripts refuse to run otherwise). Console = counts only;
  one audit event per run holds counts, never values.
- One transaction per person; a failure is reported and the run continues; a second run finishes the rest.
- A person is found through `employments.emp_id` (= legacy `em_id`). A row with `updated_by IS NOT NULL` (edited in the app) is never overwritten.

## Approaches
- **A (chosen): separate `extract-profiles` + `load-profiles` scripts**, same shape as the employee import (extract -> review -> dry run -> apply).
  Re-runnable per section, independent of the employee loader, easy to reconcile.
- B: extend `load-employees` to write the profile in the same transaction. Rejected: couples a finished, applied import to new data, and a
  profile problem would block a person's employment load.
- C: a one-off SQL copy. Rejected: no cleaning, review, idempotency or exceptions file.

## Design
**Sources:** `hrm_emp_master` (`em_gender`, `em_dob`, `hrm_religion`, `blood_slno`, `em_phone`, `addressPermnt1/2`, `hrm_pin1`, `em_region`,
`addressPresent1/2`, `hrm_pin2`, `hrm_region2`, `em_salutation`, `update_date`) and `hrm_emp_languages_known` (read/write/speak per language).

**Personal -> `person_profiles`:** `date_of_birth`; `gender` (legacy 1 = MALE, 2 = FEMALE, confirmed by the salutation cross-check:
1,018 / 3,881 split with about 58 contradicting salutations); `religion_id`, `blood_group_id` through the legacy-id maps of the already loaded masters;
`phone` from `em_phone`. Left empty: marital status, nationality, spouse/guardian, notice period, remarks.

**Contact -> `person_addresses`:** a PERMANENT and a PRESENT row (`line1`, `line2`, `pincode`, `locality_id` from `em_region`/`hrm_region2`; `district_id` and
`state_id` taken from the locality where the masters link them). Identical present and permanent addresses (4,560 people) still get both rows.
A malformed PIN (8 people) is stored empty with an exception row; the address still loads. `line1` is required by the table: an empty source line is skipped with an exception.

**Languages -> `person_languages`:** Malayalam, Hindi, English, Tamil, Arabic with read/write/speak. A row with all flags zero creates nothing
(2,777 rows). People with several rows (79) are merged by OR of the flags. People without a row get no language rows.

**Rehired people (several legacy em_ids on one person):** the most recent employment's values win (by `update_date`, then higher `em_id`);
differing values are listed in the conflicts file for HR. (Proposed by me; the owner was asked to confirm and did not object.)

**Gender contradictions:** the code wins; each person whose salutation disagrees goes to `profile-exceptions.csv` for HR.

**Edited in the app:** a profile/address/language row with `updated_by IS NOT NULL` is skipped and counted.

**Files (all under `database/ops/hr-import/private/`):** `profile-plans.jsonl`, `profile-exceptions.csv`, `profile-conflicts.csv`, `profile-load-report.csv`.
Scripts: `scripts/hr-import/extract-profiles.mjs`, `load-profiles.mjs [--dry-run|--apply|--em-id N|--limit N]`, `verify-profiles.mjs` (source vs CHAMS counts, read-only).
Pure planning module: `src/features/profile/import/profile-plan.js` (one legacy person -> plan + issues), tested without a database.

## Left to the builder
Exact column names of the master id maps (the `*.load-report.csv` files); how locality links to district/state in CHAMS; CSV layouts; test fixtures;
wording of exception reasons. Anything that needs a new table or column goes back to the owner first.

## Tests and gates
Tests are written, not run until the owner approves (CLAUDE.md). `--apply` runs only after the dry run was shown and approved. Lint and build before finishing.
