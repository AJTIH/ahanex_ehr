# Design: import of Statutory and Bank details from medi_hrm

DRAFT, awaiting owner answers (see "Owner questions"). Slice 3 of the section imports; slice 1 is [`design-hrm-profile-import-personal.md`](./design-hrm-profile-import-personal.md),
slice 2 [`design-hrm-profile-import-lists.md`](./design-hrm-profile-import-lists.md) (both applied). Target tables: `person_statutory`, `person_bank` (migration 0050, built, empty).

## Intent and why
HR needs each employee's PAN, Aadhaar, passport, PF/UAN/ESI numbers and bank account in the new profile. The legacy data sits in clear text in `medi_hrm`
(read-only archive). This is the most sensitive import: a mistake leaks identity and bank data, so the design favours "import less, flag more, leave no plaintext behind".

## Goals
- Fill `person_statutory` (PAN, Aadhaar, passport, PF status/no, UAN, ESI status/no) and `person_bank` (bank, branch, account no, IFSC) for imported persons.
- Same pipeline as slices 1-2: read-only extract, dry run, trial `--limit`, `--apply`, verify; idempotent; counts reconcile; exceptions to an HR file.
- Values are encrypted with the application's own crypto, never stored or logged in clear.

## Non-goals / anti-goals
- No licence, NPS, LWF (no legacy source named), no salary type (not in the named sources; left empty), no schema change, no write to `medi_hrm`.
- Anti-goals: an imported number that fails the app's format check (the app could never re-save it); plaintext in console, logs, audit rows, tracked files or left on disk after the apply;
  overwriting a section HR already typed in the app.

## Constraints
- Source is production: SELECT only through `assertSelectOnly`, `SET SESSION TRANSACTION READ ONLY`, `LEGACY_DB_*` from `.env`.
- The loader uses the **same functions as the app** (`encryptValue`, `hashValue(value, undefined, kind)`, `last4`, `normalise`) from `src/lib/profile/profile-crypto.js` and the same
  format rules as `sensitive-validation.js` (the schema's field schemas are reused, not copied, so the import can never accept what the app rejects). It refuses to start without a valid
  `PROFILE_ENCRYPTION_KEY` (crypto already fails closed, and refuses the published dev key outside NODE_ENV=test); the check runs before any file is read.
- Idempotency: **a section is imported for a person only when the person has NO row in `person_statutory` / `person_bank`** (rows exist only if imported or typed in the app); otherwise `skipped: has_rows`.
  Rows are written with INSERT, never upsert (an upsert on a hash collision would touch another person's row, same reason as `statutoryService`).
- One transaction per person and section (`person_statutory` insert + `person_profile_sections` token touch + audit row). A failure is reported and the run continues.
- Output holding values only in `database/ops/hr-import/private/` (git-ignored; scripts refuse to run if not ignored). Console = counts only. No value, hash or ciphertext in any message.

## Approaches
- **A (chosen):** `extract-sensitive` (read-only, writes a plan file) + `load-sensitive` (`--dry-run|--apply|--section statutory|bank|all|--em-id|--limit`) + `verify-sensitive`, pure planning module
  `src/features/profile/import/sensitive-plan.js` (one legacy person -> plan + issue codes, testable without a database), loader core `scripts/hr-import/sensitive-load-core.mjs`.
- B: loader reads Legacy directly (no plan file). Attractive here because no plaintext rests on disk. Trade-off: no reviewable middle step and every dry run reads production again. **Recommended variant** (question 9): the loader runs the
  extract in memory and no value file is ever written; HR reviews counts and exception codes (no values). The document works either way; if a plan file is kept, the cleanup step below is mandatory.
- C: call `statutoryService.save` / `bankService.save` per person. Rejected: they need an acting user with HR.SENSITIVE.VIEW and the sensitive switch, would write one UPDATE-style audit row per save, and enforce per-request rate/guards meant for people.

## Design

### Extract (read-only; proposed queries, column names beyond those named are assumptions the builder confirms with `DESCRIBE`)
1. `SELECT em_id, em_passport_no, em_pan_no, em_adhar_no, em_bank, em_account_no, em_ifsc, em_bank_branch FROM hrm_emp_personal` (one row per em_id expected).
2. `SELECT em_id /* employee key: confirm name */, em_pf_status, em_pf_no, em_uan_no, em_esi_status, em_esi_no FROM hrm_emp_pfesi`.
3. `SELECT bank_slno, bank_mastname, bank_name, bank_ifsc, bank_status FROM hrm_bank` (address not needed).
Join to persons through `employments.emp_id` = `em_id`. Rehired people (several em_ids on one person): the most recent employment's non-empty value wins per field (by `update_date`, then higher `em_id`);
differing non-empty values are listed as `conflict_<field>` (codes only) for HR. Two rows for one em_id in `hrm_emp_pfesi`: same rule, counted.

### Value cleaning (before validation; the app's normalisation is applied last)
Trim; collapse inner whitespace; then treat as **empty (not an error)** a value that is blank, only zeros / dashes / dots / slashes, or one of NA, N/A, NIL, NULL, NONE, NOT, NOT AVAILABLE, APPLIED, PENDING, "-" (case-insensitive).
Empty = nothing imported for that field, counted as `placeholder` (not `bad_format`). Dry run reports the count of each placeholder class by field (counts only, so the list can be extended after review).

### Field mapping and validation
| Legacy | CHAMS column(s) | Rule | If it fails |
| --- | --- | --- | --- |
| `em_pan_no` | `pan_enc`, `pan_last4`, `pan_hash` | `^[A-Z]{5}[0-9]{4}[A-Z]$` after strip/upper | rejected: field not imported, code `bad_pan`; person's other fields still load |
| `em_adhar_no` | `aadhaar_enc/_last4/_hash` | 12 digits, first digit 2-9 | rejected, `bad_aadhaar` (and see Q1 whether imported at all) |
| `em_passport_no` | `passport_enc/_last4` | `^[A-Z][0-9]{7}$` | rejected, `bad_passport` |
| `em_pf_status` | `pf_status` | 1/Y/YES -> 1 else 0 | unknown value -> 0 + `bad_pf_status` |
| `em_pf_no` | `pf_no_enc/_last4` | up to 30 of `A-Z0-9/-`, one letter/digit | rejected, `bad_pf_no` |
| `em_uan_no` | `uan_enc/_last4` | 12 digits | rejected, `bad_uan` |
| `em_esi_status` / `em_esi_no` | `esi_status`, `esi_no_enc/_last4` | as PF | as PF |
| `em_bank`, `em_bank_branch` | `bank_id`, `branch` | see Bank resolution; branch trimmed, max 150 | over-long -> cut + `branch_cut` |
| `em_account_no` | `account_no_enc/_last4` | 6-20 digits after stripping spaces/hyphens | rejected, `bad_account` |
| `em_ifsc` | `ifsc` (plain) | `^[A-Z]{4}0[A-Z0-9]{6}$` | rejected, `bad_ifsc` |

**Rejected vs imported-with-flag:** a value that fails the app's format is **never imported** (rejecting is safer than storing a number the user cannot correct through the same validation; HR sees the exception code and re-enters it from the paper record). A valid value that is merely suspicious is imported and flagged: `ifsc_bank_mismatch` (IFSC prefix disagrees with the resolved bank), `status_without_number` (PF/ESI status = 1 but no number), `number_without_status` (number present but status 0; status set to 1 would be inventing a fact, so left 0), `short_for_tail` (value under 8 characters, `last4` empty by design).
Dry run reports, per field, COUNTS of: present, empty, placeholder (by class), valid, `bad_*`, length distribution buckets (count by length only, no values), non-digit characters in digit-only fields, and a checksum-free "looks like another field" check (e.g. a 12-digit value in the PAN column) as a count.
A numeric account number that Excel/legacy truncated to scientific notation (contains `E+`) is rejected `bad_account`.

### Duplicates (same PAN / Aadhaar on two people)
The DB enforces UNIQUE on `pan_hash` / `aadhaar_hash`. Rule: planning groups by hash in memory; **if one hash occurs on more than one person, none of the group gets that number** (we cannot know who is right; arbitrarily giving it to the first would mislead), each person gets exception `duplicate_pan` / `duplicate_aadhaar` and the rest of their row loads. The groups (person ids, no values) go to `sensitive-conflicts.csv` for HR. Rehired people (several em_ids, ONE person) are not duplicates. A duplicate against a number already in CHAMS (typed in the app) is treated the same at load time (the pre-check `findStatutoryHashOwner`, plus catching the UNIQUE error).

### Bank resolution
`banks` master has `legacy_id` (= `hrm_bank.bank_slno`) and `name`, so it is presumably loaded from `hrm_bank`. Resolution order per person: (1) `em_bank` as `bank_slno` -> `banks.legacy_id` (confirm during extract that `em_bank` is the slno and not free text); (2) else normalised name match of `em_bank` against `banks.name` (case/space/punctuation-insensitive); (3) else IFSC prefix (first 4 letters) against the IFSC prefix seen on the resolved banks of the legacy `hrm_bank.bank_ifsc`; (4) else `bank_id` stays NULL and the row still loads with branch/account/IFSC, code `unmapped_bank`.
**No bank is created** by this import (a new master row is a campus-wide decision with a typo risk; the dry run lists unmapped bank names as distinct-value counts only after HR approves showing names, bank names are not personal data so this one list MAY show names). Inactive banks (`bank_status`) resolve normally (the service allows an unchanged deactivated bank). Campus: the person's employment campus.
A row is written to `person_bank` only if at least one of bank/branch/account/IFSC survived.

### Section token, verified flag, actor
Each section insert also touches `person_profile_sections` (STATUTORY / BANK) like the service so the app's optimistic lock sees a section. There is **no verified flag** on either table (only relatives have `mrd_verified`);
imported values are simply `created_by IS NULL AND updated_by IS NULL`, which is the existing marker of "imported, not typed in the app". The profile UI shows no "verified" for these sections, so none is invented.
**Actor:** none (NULL `created_by`/`updated_by`, `actor_user_id` NULL on the audit row), exactly as slices 1-2, so the import is distinguishable from any human or service account and needs no sensitive-access switch.

### Audit
One audit row **per person and section**, same transaction, `event_type 'IMPORT'`, `entity_type 'person_statutory' | 'person_bank'`, `entity_id` = person id, `summary "Profile import: statutory details"`,
`new_values {source:'medi_hrm', fields:[names of columns written, e.g. ["pan","uan"]], flagged:[codes], masked: absent}`. Field NAMES and counts only: no value, no last4, no hash, no ciphertext (stricter than the service, which logs last4). Plus one run-level summary row (counts per section/outcome), as in the earlier loaders. Refusals/duplicates are written with the existing safe path outside the rolled-back transaction, names only.
Writing sensitive rows via audited IMPORT rows keeps the Reveal audit contract intact: first reveal still produces `SENSITIVE_READ` rows.

### Safety of the plan files (plaintext!)
`sensitive-plans.jsonl` (if kept; see approach B) holds PAN/Aadhaar/account numbers in clear. Therefore: written only under `database/ops/hr-import/private/`; the script verifies the folder is git-ignored AND not inside a synced/shared path, creates the file with mode 0600 (on Windows: ACL restricted to the running account via `icacls`), refuses to run if the file exists from an earlier run without `--overwrite`, and never prints a path's content. `sensitive-exceptions.csv`, `sensitive-conflicts.csv`, `sensitive-load-report.csv` hold ids and codes only (no values) and may be shared with HR. **Delete the plan file as soon as `--apply` finishes** and verify passes (runbook step), using a secure overwrite-then-delete where the OS allows; also remove it after any aborted run. Backups of the drive must exclude `private/`.
`verify-sensitive` compares counts source vs CHAMS and, for a random sample of 20 persons per section, re-encrypts-free checks: decrypt-compares inside the script and prints only "match/mismatch counts" (never values).

### Rollback / undo
Never delete a person's section blindly, and never touch a row with `updated_by IS NOT NULL` (edited in the app). A bad import is undone by **clearing** (not deleting history): for persons whose `person_statutory`/`person_bank` row has both audit columns NULL, set the encrypted, last4, hash columns and flags to NULL/0 (keeping the row, so the section token and audit trail stay consistent), write one audit row `IMPORT_ROLLBACK` (names only), then re-run `--apply`. If the owner prefers removal, a row with both columns NULL may be deleted only after the owner sees the statements (same rule as the lists runbook). Because the loader is idempotent by "no row", a cleared row (row exists, all values NULL) would show `has_rows`; so the rollback deletes rows for the cleared persons if a re-run is wanted. Rolling back never touches `medi_hrm`. The encryption key must be backed up before apply: losing it makes every imported value unreadable.

### Files and run order (runbook to be written with the build, same layout as the lists runbook)
| # | Command | Writes |
| --- | --- | --- |
| 0 | check `.env` (`PROFILE_ENCRYPTION_KEY` real, backed up; `private/` ignored) | nothing |
| 1 | `node scripts/hr-import/extract-sensitive.mjs` | `private/sensitive-plans.jsonl` (0600), `sensitive-exceptions.csv`, conflicts; counts on screen |
| 2 | `load-sensitive.mjs --dry-run` | `sensitive-load-report.csv` (`em_ids, person_id, section, result, reason, fields`) |
| 3 | `--apply --limit 20` (trial on dev), review, then `--apply` | the two tables, audit rows |
| 4 | `verify-sensitive.mjs` | nothing; "unexplained differences: 0" |
| 5 | **Cleanup:** delete `sensitive-plans.jsonl` (secure delete), confirm gone | - |

## Risks
- **Aadhaar legal status (Q1):** storing full Aadhaar numbers is restricted by the Aadhaar Act / UIDAI rules (storage only where lawful purpose, ideally masked or tokenised). Encryption and the two-key reveal reduce exposure but the legal basis is the owner's/legal's decision; `open-questions.md` has no entry yet (only PR1 mentions it). Mitigation: Aadhaar can be skipped or imported masked (last4 only, no `_enc`/`_hash`) by one flag.
- Plaintext plan file on disk (mitigated above; in-memory option removes it).
- Legacy data quality: placeholders, transposed fields, shared numbers (family members' PAN/account), PF numbers in free format; handled by reject-and-flag, but HR workload could be large; the dry run sizes it first.
- Dev encryption key or an unbacked key: refused/guarded; losing the key loses all imported values.
- Audit/log leakage: no values anywhere; tests assert audit payloads and console output contain no sample value.
- Hash collisions with real duplicates silently dropping numbers: reported, not hidden.
- Snapshot drift at cutover: persons with rows already show `has_rows` and will not receive newer legacy values (same caution as the lists runbook).
- Authorization unchanged: after import the data is readable only through the existing Reveal path (two keys, rate limited, audited).

## Owner questions
See the list at the end of the chat summary; recorded in `open-questions.md` once answered (Q-S1..Q-S9):
1. Aadhaar: import it at all? Full (encrypted), masked (last4 only), or skip until a legal basis is confirmed?
2. Duplicate PAN/Aadhaar across people: confirm "none of the group gets it, listed for HR" (alternative: first/latest wins).
3. Invalid-format values: confirm "never imported" (alternative: import with a flag), including account numbers that are not 6-20 digits.
4. Banks: confirm no bank is created from legacy; unmapped banks get `bank_id` empty (alternative: create missing banks after a list is approved).
5. PF/ESI status without a number or a number with status 0: confirm "leave status as legacy says / 0" with an exception for HR.
6. Rehired people: confirm "latest employment's non-empty value wins" for statutory/bank fields.
7. Is `em_bank` the `hrm_bank` slno (or free text)? And is there a legacy salary-type source to fill `salary_type`, or leave empty?
8. Is HR to see imported rows as "unverified"? (The tables have no verified flag; adding one is a schema change.)
9. Plan file: keep a reviewable plaintext plan file (with mandatory delete step) or run extract in memory and never write values to disk (recommended)?

## Left to the builder
Exact legacy column names for the employee key in `hrm_emp_pfesi`; CSV layouts; fixtures (synthetic values only); placeholder word list tuning after the dry run; wording of codes. New tables/columns go back to the owner.

## Tests and gates
Tests written, not run until the owner approves. Unit: planner (placeholders, formats, duplicates, rehire merge, bank resolution), loader refuses without key, audit payload has no values. Integration (`chams_test`): insert, `has_rows` skip, duplicate-hash handling, token touch, rollback.
`--apply` only after the dry run was shown and approved. Lint and build before finishing.

## Owner decisions and findings 2026-11-22
Owner answered "your recommendations": (1) **Aadhaar is NOT imported** (skipped until the legal basis is confirmed; the loader has no Aadhaar path, the extract does not read `em_adhar_no`); (2) a PAN/other hash shared by several people: none of the group gets it, listed for HR; (3) invalid-format values are never imported, flagged for HR; (4) no bank is created, an unmapped bank leaves `bank_id` empty; (5) PF/ESI status without a number, or a number with status 0: keep the legacy status (or 0) plus an exception for HR; (6) rehired people: the latest employment's non-empty value wins; (8) no verified flag, no schema change; (9) **the extract runs in memory, no plaintext values are written to disk** (counts and codes files only).
Findings (schema and counts only, no values): `hrm_emp_pfesi` is keyed by `em_id` (also `em_no`); `em_bank` is an **int** (3 distinct values among 4,591 rows; 2,130 equal an `hrm_bank.bank_slno`, 684 empty, the rest placeholders), so it is the bank slno, not free text; `em_bank_branch` is also an int (a branch id with no known master): not imported; `hrm_emp_personal.salarytype` (int) exists as a possible source for salary_type: map only if a CHAMS salary-type master with a legacy id exists, otherwise leave empty and list it. Out of scope: NPS, LWF, `em_license_no`.
