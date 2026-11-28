# Runbook: HRM profile import (Qualifications, Registrations, Experience, Relatives)

Design: [`design-hrm-profile-import-lists.md`](./design-hrm-profile-import-lists.md). Plan: [`plan-hrm-profile-import-lists.md`](./plan-hrm-profile-import-lists.md).
Needs the employee import applied (persons and employments exist), the lookup masters loaded (education levels, courses incl. "SSLC (10th Standard)" under 10th and "B.Sc Nursing" under BSc Nursing,
specializations, boards, universities, registration councils incl. "Other"), `LEGACY_DB_*` (read-only) and `DB_*` in `.env`, and `database/ops/hr-import/private/` ignored by git.
All output with personal data stays in `private/`; the console prints counts only.

## Run order

| # | Command | Writes | What to check |
| --- | --- | --- | --- |
| 1 | `node scripts/hr-import/extract-lists.mjs` | `private/list-plans.jsonl`, `private/list-exceptions.csv` (read-only on `medi_hrm`) | people with rows, planned rows per section, issue counts |
| 2 | `node scripts/hr-import/load-lists.mjs --dry-run` | `private/list-load-report.csv` (nothing in the database) | per section `in N = X to load + Y skipped + Z rejected`, no "DOES NOT BALANCE" |
| 3 | `node scripts/hr-import/load-lists.mjs --apply --section qualifications --limit 50` (trial), then `--apply` for everything | the four list tables; one audit event per section with counts | same lines with `loaded` |
| 4 | `node scripts/hr-import/verify-lists.mjs` | nothing | `unexplained differences: 0` (exit code 1 otherwise) |

Options for 2 and 3: `--section qualifications|registrations|experience|relatives|all`, `--em-id N`, `--limit N`, `--campus <code>` (default TMC).

## What HR reads

`list-exceptions.csv` (`em_id, section, code`), no values in it:
- qualifications: `no_education`, `bad_year`, `no_course` (a course-less row of a level other than 10th / BSc Nursing; the row is not loaded), `unmapped_<master>`.
- registrations: `no_council`, `council_assumed_other` (the number was loaded under the council "Other"; correct the council in the app).
- experience: `no_institution` (row not loaded), `reversed_dates` (loaded with both dates empty).
- relatives: `no_name`, `no_mrd`, `duplicate_mrd` (the first is kept), `unknown_relation` (loaded as "Relative"), `bad_age`, `bad_mobile`.
- all sections: `over_limit_<section>` (more than 100 rows for one person: the rest are not loaded).

`list-load-report.csv` (`em_ids, person_id, section, result, reason, rows`): `loaded`, `skipped` (`no_person`, `has_rows`, `all_dropped`), `rejected` (database error code).

## Rules the loader follows

A section is imported for a person only when the person has no row at all in that section's table (imported or typed in the app); otherwise `skipped: has_rows`. A second run therefore changes nothing.
Relation codes: 1 Spouse, 2 Father, 3 Mother, 6 Sibling, 7 Child (confirmed by the owner). The legacy salary column is never read. `mrd_verified` stays 0.

## Rehearsal and cutover

`medi_hrm` here is a snapshot: rehearse on the dev database, then at cutover re-run step 1 against the live read-only account and steps 2-4. People with rows already show `has_rows`.
**Cutover caution:** a person who gained legacy rows since the snapshot but already has imported rows in a section will not get the new rows (the rule above). Handle those few by hand, or roll back the section for that person first.

## Rollback

Rows written by the import have `created_by IS NULL AND updated_by IS NULL`. To undo a rehearsal, delete the rows of the imported persons in the four tables where both columns are NULL (never a row with `updated_by` set), then run step 3 again. Show the statements to the owner before running them.
