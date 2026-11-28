# Runbook: HRM profile import (Statutory and Bank, sensitive)

Design: [`design-hrm-profile-import-sensitive.md`](./design-hrm-profile-import-sensitive.md) (read its last section: owner decisions of 2026-11-22). Plan: [`plan-hrm-profile-import-sensitive.md`](./plan-hrm-profile-import-sensitive.md).

## What is imported, and what is not

Imported: PAN, passport (only if the legacy column exists), PF number + status, UAN, ESI number + status; bank (resolved from the bank id), account number, IFSC.
**Not imported:** Aadhaar (not even read: owner decision, no legal basis yet), NPS, LWF, licence, bank branch (a branch id with no master), salary type (counted only).
Values that fail the app's own format check are never imported; they are listed for HR by code.

## Hard requirements

1. **Run it on this server** (the one that holds the CHAMS database and the production `.env`): the import needs `LEGACY_DB_*` (read-only account), `DB_*` and the key. Do not copy `.env` or the key to another machine.
2. **`PROFILE_ENCRYPTION_KEY` must be the production key**, the one the running app uses and that is backed up off the server (`runbook-profile-encryption-key.md`). Anything imported under another key can never be read by the app. The scripts refuse a missing key, a malformed key, the published development key from `.env.example`, and `NODE_ENV=test`, before they open any database.
3. **No plaintext file exists.** The scripts read legacy, plan, and write CHAMS inside ONE process; clear-text PAN / account numbers live only in that process's memory and vanish when it ends. Nothing sensitive is printed, logged, written to a file or put in an audit row (audit rows name fields and codes). The files it writes hold em_ids, person ids, field names and codes only. There is nothing to delete afterwards and nothing to exclude from backups except what already is (`database/ops/hr-import/private/` stays git-ignored; the scripts refuse to run if it is not).
4. `database/ops/hr-import/private/` ignored by git. The employee import applied (persons and employments exist). Banks master loaded (so `banks.legacy_id` resolves).

The script is run directly (`node scripts/hr-import/load-sensitive.mjs`); it registers the worker module hook itself, so no `--import` flag is needed.

## Run order

| # | Command | Writes | What to check |
| --- | --- | --- | --- |
| 0 | check `.env`: `PROFILE_ENCRYPTION_KEY` real and backed up | nothing | |
| 1 | `node scripts/hr-import/load-sensitive.mjs --dry-run` | `private/sensitive-load-report.csv`, `sensitive-exceptions.csv`, `sensitive-conflicts.csv` (nothing in the database) | per section `in N = X to load + Y skipped + Z rejected`, no "DOES NOT BALANCE"; exception code counts; duplicate PAN groups; unmapped bank ids; per-field counts (valid / empty / placeholder classes / bad with a length bucket) |
| 2 | show the dry run counts to the owner; HR looks at the exceptions file | | extend the placeholder list if a class of junk is counted as `bad_*` |
| 3 | `node scripts/hr-import/load-sensitive.mjs --apply --limit 20` (trial on dev), then `--apply` | the two tables, section tokens, one audit row per person and section + a run summary row | same lines with `loaded` |
| 4 | `node scripts/hr-import/verify-sensitive.mjs` | nothing | `unexplained differences: 0; sample mismatches: 0` (exit code 1 otherwise) |

Options: `--section statutory|bank|all`, `--em-id N`, `--limit N`, `--campus <code>` (default TMC). `verify-sensitive` also takes `--sample N` (default 20 imported rows per section, chosen at random; it decrypts and compares each value and the PAN hash in memory and prints only match / mismatch counts).
`--em-id` and `--limit` narrow only what is written; duplicate-PAN detection always sees every legacy person.

## What HR reads

`sensitive-exceptions.csv` (`em_id, code, field`), no values:
- `bad_pan`, `bad_passport`, `bad_pf_no`, `bad_uan`, `bad_esi_no`, `bad_account`, `bad_ifsc` (not imported: re-enter from the paper record), `bad_pf_status`, `bad_esi_status` (status set to 0).
- `duplicate_pan` (same PAN on several people in the legacy data: none of them got it; see `sensitive-conflicts.csv`), `duplicate_pan_existing` (already on another person in CHAMS).
- `conflict_<field>` (a rehired person's employments disagree; the latest non-empty value was used), `duplicate_pfesi_row`.
- `status_without_number` (PF/ESI status 1, no number), `number_without_status` (number present, status left 0), `short_for_tail` (under 8 characters: no clear last-four is kept).
- `unmapped_bank` (bank id left empty; no bank is created), `ifsc_bank_mismatch` (IFSC prefix differs from the resolved bank; imported anyway).

`sensitive-conflicts.csv` (`group, field, em_id`): em_ids sharing a PAN. `sensitive-load-report.csv` (`em_ids, person_id, section, result, reason, fields, flagged`): `loaded` / `would load`, `skipped` (`no_person`, `has_rows`, `all_dropped`), `rejected` (database error code, never the message).

## Rules the loader follows

A section is imported for a person only when the person has NO row in `person_statutory` / `person_bank` (INSERT, never upsert); otherwise `skipped: has_rows`, so a second run changes nothing and rows typed in the app are never touched. Imported rows have `created_by IS NULL AND updated_by IS NULL`. After the import the data is readable only through the existing Reveal path (two keys, rate limited, audited).

## Rollback

Rolling back never touches `medi_hrm` and never a row with `updated_by` set (edited in the app). Show the statements to the owner before running them. For the persons of the import (here `<ids>` = person ids from `sensitive-load-report.csv`, result `loaded`):

1. Write one audit row per section: `INSERT INTO audit_events (event_type, entity_type, summary, new_values) VALUES ('IMPORT_ROLLBACK', 'person_statutory', 'Profile import rolled back', '{"people": N}')` (same for `person_bank`).
2. `DELETE FROM person_statutory WHERE person_id IN (<ids>) AND created_by IS NULL AND updated_by IS NULL;` and the same for `person_bank`. The loader skips a person who has a row, so a cleared (all-NULL) row would still count as `has_rows`; deleting is what allows a re-run. The `person_profile_sections` token rows may stay (the app reads the stored token); the next import bumps it.
3. Run step 3 of the run order again.

If the wrong key was used, rollback is the only fix: re-importing under the right key needs the rows deleted first. **Losing the key makes every imported value unreadable**, so confirm the off-server backup before `--apply`.

## Rehearsal and cutover

`medi_hrm` here is a snapshot; rehearse on the dev database with the production key, then at cutover run the dry run and apply against the live read-only account. People with rows already show `has_rows` and will not receive newer legacy values (handle those few by hand or roll back that person first).
