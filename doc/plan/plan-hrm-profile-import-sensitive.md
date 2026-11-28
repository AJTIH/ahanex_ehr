# HRM Profile Import (Statutory and Bank, sensitive) Plan

> **Repo overrides (CLAUDE.md beat the generic workflow):** the user commits manually (no `git add` / `git commit`). Tests are written, and run only when the user says so. Gates run by the agent: `npm run lint`, `NODE_ENV=production npm run build`. No script was run against any database while building this. No schema change.

**Goal:** Fill `person_statutory` (PAN, passport, PF no./status, UAN, ESI no./status) and `person_bank` (bank, account number, IFSC) for the persons already imported, from `hrm_emp_personal`, `hrm_emp_pfesi` and `hrm_bank`.

**Spec:** [`design-hrm-profile-import-sensitive.md`](./design-hrm-profile-import-sensitive.md), **including "Owner decisions and findings 2026-11-22"** which overrides the earlier text:
Aadhaar is NOT imported (not read, no code path); the extract runs IN MEMORY and no plaintext value touches disk, console, log or audit; no NPS, LWF, licence, bank branch; salary type left empty (no master with a legacy id).

## Architecture (differs from slices 1-2 on purpose)

Slices 1-2 are `extract` (plan file) + `load` (reads the plan file). Here a plan file would hold clear-text PAN and account numbers, so there is **no plan file**: one process does extract + plan + load.

```
src/features/profile/import/sensitive-queries.js   fixed SELECT / SHOW statements (no Aadhaar/NPS/LWF/licence/branch); column lists built from SHOW COLUMNS through a whitelist
src/features/profile/import/sensitive-plan.js      pure: cleanValue, planSensitive (one em_id), mergeSensitivePlans (rehire), dropDuplicateHashes, bank index + applyBank
scripts/hr-import/sensitive-hook.mjs               registers worker/loader.mjs so the app's crypto and validation modules ("@/" alias, "server-only") load in plain Node
scripts/hr-import/sensitive-legacy.mjs             legacy READ ONLY (assertSelectOnly + READ ONLY session) -> in-memory plans
scripts/hr-import/sensitive-load-core.mjs          testable core: assertEncryptionReady, preparePeople, loadSensitive, verifySensitive
scripts/hr-import/load-sensitive.mjs               flags, connections, report files (counts / em_ids / codes only)
scripts/hr-import/verify-sensitive.mjs             counts + decrypt/hash sample check, nothing printed but counts
src/features/profile/test/sensitive-plan.test.js, sensitive-load-core.test.js   unit
src/features/profile/integration/sensitive-import.test.js                        integration (in-memory plans)
doc/plan/runbook-hrm-profile-import-sensitive.md
```

## Rules the code follows

- **Same crypto and formats as the app.** `encryptValue`, `hashValue(value, undefined, "pan")`, `last4` from `src/lib/profile/profile-crypto.js`; every value is validated with the app's own field schemas (`panField`, `passportField`, `pfNoField`, `uanField`, `esiNoField`, `accountNoField`, `ifscField` of `sensitive-validation.js`), never a copy of the regex. A value the app would reject is never imported (`bad_*` code).
- **Refuses to run** without `PROFILE_ENCRYPTION_KEY`, with a malformed key, with the published development key, or with `NODE_ENV=test` (scripts); the check runs before any database is opened.
- **Legacy is read-only:** fixed statements through `assertSelectOnly`, `SET SESSION TRANSACTION READ ONLY`.
- **Cleaning:** blank / only zeros-dashes-dots-slashes / NA, N/A, NIL, NULL, NONE, NOT, NOT AVAILABLE, APPLIED, PENDING = empty (counted as `placeholder:<class>`, not an error).
- **Person:** `employments.emp_id` -> person (campus). Rehired: latest employment (start date, then higher Emp ID) non-empty value wins per field; a differing older value is a `conflict_<field>` code. Two `hrm_emp_pfesi` rows for one em_id: the later row wins (`duplicate_pfesi_row`; the table has no date column).
- **Idempotency:** a section is imported only for a person with NO row in its table; `INSERT`, never upsert; one transaction per person and section = row + `person_profile_sections` token + one `IMPORT` audit row (`fields` = field NAMES, `flagged` = codes; no value, last4, hash or ciphertext). `created_by` / `updated_by` stay NULL (marker of an imported row).
- **Duplicate PAN** across people (in the legacy set, or already on another person in CHAMS): none of the group gets it, others fields still load; `duplicate_pan` / `duplicate_pan_existing`; `sensitive-conflicts.csv` lists em_ids only.
- **Banks:** `em_bank` = `hrm_bank.bank_slno` -> `banks.legacy_id`; else the legacy bank's name matched (case/space/punctuation-insensitive) to `banks.name`; else the IFSC prefix when exactly one bank carries it; else `bank_id` NULL + `unmapped_bank`. No bank is created. `ifsc_bank_mismatch`, `status_without_number`, `number_without_status`, `short_for_tail` are flags on imported values.
- Output: counts, em_ids, person ids, field names, codes. Errors print only the database error code.

## Tasks (all done 2026-11-22; tests written, not run)

- [x] Queries + pure planner + unit tests (`sensitive-plan.test.js`: placeholders, formats, status mapping, rehire merge, duplicates, bank resolution, SQL guard, no Aadhaar).
- [x] Core + key-guard unit test (`sensitive-load-core.test.js`) and integration test (`sensitive-import.test.js`: crypto round trip, audit without values, has_rows, typed-row skip, duplicate PAN in set and in CHAMS, no_person, dry run, unmapped bank creates no bank, rehire, all_dropped, verify mismatch).
- [x] Scripts `load-sensitive.mjs`, `verify-sensitive.mjs`, runbook.
- [ ] **Pending (owner):** approve the test run; confirm on the real snapshot that `hrm_emp_personal.em_passport_no` and `hrm_emp_pfesi` columns exist as named (the loader fails with a named missing column, or silently skips an absent optional column); dry run on dev with the production key; trial `--apply --limit 20`; `--apply`; `verify-sensitive`.

## Test commands (not run)

`npx vitest run src/features/profile/test/sensitive-plan.test.js src/features/profile/test/sensitive-load-core.test.js`
`npx vitest run --config vitest.integration.config.mjs src/features/profile/integration/sensitive-import.test.js`
