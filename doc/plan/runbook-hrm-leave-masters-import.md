# Runbook: HRM leave and attendance masters import (leave types, shifts, holidays, department shift matrix)

Design: [`design-hrm-leave-masters-import.md`](./design-hrm-leave-masters-import.md). Plan: [`plan-hrm-leave-masters-import.md`](./plan-hrm-leave-masters-import.md).
Needs migrations `0052` and `0053` applied, the structure import applied (`load-structure.mjs --apply`, which writes `database/ops/hr-import/structure-map.csv`; only the matrix needs it), `LEGACY_DB_*` (read-only) and `DB_*` in `.env`,
and `database/ops/hr-import/private/` ignored by git. The console prints counts only; legacy ids and codes go to `private/`.

## Run order

| # | Command | Writes | What to check |
| --- | --- | --- | --- |
| 1 | `node scripts/hr-import/extract-leave-masters.mjs` | `private/leave-master-plans.jsonl`, `private/leave-master-exceptions.csv` (read-only on `medi_hrm`) | legacy rows per master, the **shape** of the matrix's shift column (expect `array` or `json_text`; anything else: stop and tell the owner), issue counts |
| 2 | `node scripts/hr-import/load-leave-masters.mjs --dry-run` | `private/leave-master-load-report.csv` (nothing in the database) | per master `in N = X to load + Y skipped + Z rejected`, no "DOES NOT BALANCE"; open the report: `stamped_by_*` (which seeded types got a legacy id), `created_inactive` (types CHAMS did not have), `unmatched_department` |
| 3 | `node scripts/hr-import/load-leave-masters.mjs --apply --master leave_types --limit 5` (trial), then `--apply` for everything | the four tables; one audit event per master with counts | same lines with `loaded` |
| 4 | `node scripts/hr-import/verify-leave-masters.mjs` | nothing | `unexplained differences: 0` (exit code 1 otherwise) |

Options for 2 and 3: `--master leave_types|shifts|holidays|department_shifts|all` (a run with `all` loads in that order; the matrix needs the shifts), `--limit N` (per master), `--campus <code>` (default TMC), `--dir <folder>`.

## What HR reads

`leave-master-exceptions.csv` (`master, legacy_id, code`), no values:
- leave types: `no_code` (not loaded), `name_from_code`, `odd_half_day_flag`.
- shifts: `one_time_only`, `same_start_end` (not loaded), `cross_flag_mismatch` (times won), `bad_break`, `bad_in_window`, `bad_out_window` (that optional value dropped), `code_from_id`.
- holidays: `no_name`, `bad_date` (not loaded), `year_mismatch`.
- department matrix: `no_department`, `no_shifts`, `no_known_shift` (not loaded), `unknown_shift` (that reference skipped).

`leave-master-load-report.csv`: `loaded`, `skipped` (`already_loaded`, `target_has_other_legacy_id`, `exists_same_date_name`, `unmatched_department`, `department_not_in_campus`, `no_shift_loaded`, `already_mapped`), `rejected` (a plan reason above, `code_taken`, or a database error code).
HR to-dos after the load: switch on the `created_inactive` leave types after reviewing their flags; review `created_code_suffixed` shifts; look at `unmatched_department` rows (department or section the structure import did not create).

## Legacy columns that are NOT imported (no CHAMS column; owner decision, no schema change)
`hrm_leave_type`: `is_holiday`, `is_leave`, `common_leave` (and `is_lop` beyond deriving `is_paid` of a new type) · `hrm_shift_mast`: `shft_cross_day` (recomputed from the times) · `hrm_yearly_holiday_list`: `lvetype_slno`, `hld_year`, `special_type` (only picks the type), no institution (holidays stay "all institutions") · `hrm_department_shift_master`: `dept_shift_Slno`.
The same list is printed at the end of every load run.

## Rules the loader follows
Idempotent: a master row is matched by `legacy_id`, so a second run changes nothing. A seeded leave type found by code (else name) only gets its `legacy_id` stamped. Imported holidays have no institution rows. The matrix only adds missing pairs.
Nothing HR typed is changed: a holiday with the same date and name is skipped, a typed shift with the same code makes the imported one take `code + legacy id`.

## Rehearsal and cutover
`medi_hrm` here is a snapshot: rehearse on the dev database, then at cutover re-run step 1 against the live read-only account and steps 2-4. Rows already loaded show `already_loaded`; new legacy rows load.

## Rollback
Rows created by the import have `created_by IS NULL AND updated_by IS NULL` and a `legacy_id`. To undo a rehearsal: delete the `department_shifts` rows of imported shifts, then the imported `shifts` / `holidays` / `leave_types` that nothing references (never a row with `updated_by` set), and for a **stamped** seeded leave type set `legacy_id = NULL` again (its code is in the report). Show the statements to the owner before running them.
