# Design: import of Qualifications, Registrations, Experience and Relatives from medi_hrm

Approved by the owner 2026-11-22 ("yes" to the relation-code table and the four-slice design in chat). Slice 2 of the section imports; slice 1 is
[`design-hrm-profile-import-personal.md`](./design-hrm-profile-import-personal.md) (applied). The sensitive sections (statutory, bank) stay a later slice.

## Intent and why
HR needs each employee's earlier education, council registrations, work history and hospital relatives in the new profile (migrations 0049 tables are built and
empty). `medi_hrm` stays the read-only archive.

## Goals
- Fill `person_qualifications`, `person_registrations`, `person_experience`, `person_relatives` from `hrm_emp_qual`, `hrm_emp_exp`, `hrm_emp_family_details`.
- Reviewable and repeatable like slice 1: read-only extract, dry run, `--apply`, verify; counts reconcile; exceptions go to an HR file.

## Non-goals / anti-goals
- No schema change. No previous salary (owner decision). No statutory, bank or salary data. No invented values beyond the flagged rulings below.
- Anti-goals: mixing imported rows with rows HR typed in the app; personal data in logs, audit rows or tracked files.

## Constraints
Same as slice 1: SELECT-only on production through `assertSelectOnly`, personal output only in git-ignored `database/ops/hr-import/private/`, counts only on screen,
one transaction per person and section, one audit event per run (counts only), default dry run. The list tables have no legacy key, so **idempotency rule: a person's
section is imported only when the person has NO row at all in that table (imported or typed in the app)**; otherwise it is reported `skipped: has_rows`. A second run changes nothing.
At most 100 active rows per person and section (the service's limit): extra rows go to the exceptions file.

## Approaches
- **A (chosen):** one `extract-lists` (read-only, all four sections) and one `load-lists --section <name|all>`, sharing the planning module and the loader core pattern of slice 1.
- B: four separate script pairs. Rejected: four copies of the same safety and reporting code.
- C: add a `legacy_id` column to each list table for row-level idempotency. Rejected for now: a schema change the "section is all-or-nothing per person" rule makes unnecessary.

## Design
**Qualifications (`hrm_emp_qual`, 8,813 rows):** level, course, specialization, board, university map through the masters' `legacy_id`, following the "merged into N" lines of
each master's `*.load-report.csv` (the same alias idea as slice 1). Rows with no course: level 10TH -> course "SSLC (10th Standard)", level BSC NURSING -> "B.Sc Nursing"
(both added by the reference-data load); any other course-less row -> exceptions `no_course`, not loaded. Year kept when 1950..current year else empty + `bad_year`;
mark trimmed to 40; `pass_fail` 0 -> PASS, 1 -> FAIL, null -> empty. A row that is only a registration (no education data) is not a qualification.

**Registrations (same table, rows with a registration number, about 2,870):** council from `em_reg_type` through the registration-council masters; number (60), validity `em_exp_date`,
renewal challan `em_chellan` (60) and its date `em_chellan_exp_date`. Repeated (council, number) for one person collapse to one row (latest date wins). **Ruling (mine):** a number with no council
(about 740 rows) is loaded under the council "Other" with exception `council_assumed_other`, so no number is lost; HR corrects the council in the app.

**Experience (`hrm_emp_exp`, 4,683 rows):** institution (150, required), `is_tmch` -> `is_own_hospital`, designation (150), `from_on` / `to_on` as days; `total_years` computed like the app (`totalYears`).
Both dates empty (65 rows) load with empty dates. From later than to (5 rows): both dates left empty + exception `reversed_dates`. A salary column is never read.

**Relatives (`hrm_emp_family_details`, 659 rows):** relation code -> text: 1 Spouse, 2 Father, 3 Mother, 6 Sibling, 7 Child (confirmed by the owner); any other code -> "Relative" + exception
`unknown_relation`. Name (150), sex M/F -> MALE/FEMALE, `patient_age` -> `approx_age` (0..120 else empty + `bad_age`), mobile (20, else empty + `bad_mobile`), address = line 1 + line 2 cut to 300, MRD number (30).
The same MRD twice for one person: the first is kept, the other goes to exceptions `duplicate_mrd`. `mrd_verified` stays 0 ("Not verified").

**Rehired people:** the rows of every legacy em_id of one person are combined (duplicates by the rules above collapse); a person is found through `employments.emp_id`.

**Files (all in `database/ops/hr-import/private/`):** `list-plans.jsonl`, `list-exceptions.csv` (em_id, section, code), `list-load-report.csv` (em_ids, person_id, section, result, reason, rows).
Scripts: `scripts/hr-import/extract-lists.mjs`, `load-lists.mjs [--dry-run|--apply] [--section qualifications|registrations|experience|relatives|all] [--em-id N] [--limit N]`, `verify-lists.mjs`.
Pure module: `src/features/profile/import/list-plan.js`; loader core `scripts/hr-import/list-load-core.mjs`.

## Left to the builder
Column-level fixtures, CSV layouts, the exact order of sections in one run (qualifications and registrations first), wording of exception codes. Anything needing a new table or column goes back to the owner.

## Tests and gates
Tests written, run only when the owner approves. `--apply` only after the dry run was shown and approved. Lint and build before finishing.
