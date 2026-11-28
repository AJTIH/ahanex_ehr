# Runbook: HRM profile import (Personal, Contact, Languages)

Design: [`design-hrm-profile-import-personal.md`](./design-hrm-profile-import-personal.md). Plan: [`plan-hrm-profile-import-personal.md`](./plan-hrm-profile-import-personal.md).
Needs the employee import already applied (persons and employments exist), the lookup masters loaded (religions, blood groups, localities with their districts and states),
`LEGACY_DB_*` (read-only) and `DB_*` in `.env`, and `database/ops/hr-import/private/` ignored by git (the scripts refuse to run otherwise).
All output with personal data stays in `private/`; the console prints counts only.

## Run order

| # | Command | Writes | What to check |
| --- | --- | --- | --- |
| 1 | `node scripts/hr-import/extract-profiles.mjs` | `private/profile-plans.jsonl`, `private/profile-exceptions.csv` (read-only on `medi_hrm`) | people in the source, how many have a language, issue counts |
| 2 | `node scripts/hr-import/load-profiles.mjs --dry-run` | `private/profile-load-report.csv`, `private/profile-conflicts.csv` (nothing in the database) | `in N = X to load + unchanged + skipped + rejected`, no "DOES NOT BALANCE" |
| 3 | `node scripts/hr-import/load-profiles.mjs --apply` (after the dry run was approved; try `--limit 50` first) | the three profile tables; one audit event with counts | same line, `loaded` instead of `to load` |
| 4 | `node scripts/hr-import/verify-profiles.mjs` | nothing | `unexplained differences: 0` (exit code 1 otherwise) |

Options for 2 and 3: `--em-id N` (one legacy employee), `--limit N` (first N people), `--campus <code>` (default TMC).

## What HR reads

- `profile-exceptions.csv` (`em_id, code, field`): `unknown_gender`, `gender_salutation_mismatch` (the code won; about 58 expected), `bad_dob`, `bad_phone`, `bad_pin_PERMANENT|PRESENT`, `empty_address_PERMANENT|PRESENT`. No values are in it; HR looks the person up in the app and fixes the field there.
- `profile-load-report.csv` (`em_ids, person_id, result, reason, issues`): `loaded`, `unchanged` (already imported), `skipped` (`no_person` = not in CHAMS yet, `edited_in_app` = someone changed it in the app), `rejected` (database error code). `issues` adds `unmapped_religion`, `unmapped_blood_group`, `unmapped_locality_*` for master ids the CHAMS masters do not know.
- `profile-conflicts.csv` (`person_id, field, em_ids`): a rehired person whose records differ; the most recent record was loaded.

## Rules the loader follows

Only missing rows are inserted (`person_profiles` when it has at least one value, `person_addresses` per kind, `person_languages` per language). An existing row is never changed. A row with `updated_by` set was edited in the app and is reported `edited_in_app`. A second run changes nothing. Marital status, nationality, spouse/guardian, notice period and remarks are not in the legacy data and stay empty.

## Rehearsal and cutover

`medi_hrm` here is a snapshot. Rehearse on the dev database (it is repeatable), then at cutover re-run step 1 against the live read-only account and steps 2-4 again: people added since the snapshot load, everyone else shows `unchanged`.

## Rollback

Rows written by the import have `created_by IS NULL AND updated_by IS NULL`. To undo a rehearsal: delete the `person_languages`, `person_addresses` and `person_profiles` rows of the imported persons where both columns are NULL (never a row with `updated_by` set), then run step 3 again. Show the statements to the owner before running them.
