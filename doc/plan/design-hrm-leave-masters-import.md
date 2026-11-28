# Design: import of leave types, shifts, yearly holidays and the department shift matrix from medi_hrm

Follows the pattern of [`design-hrm-profile-import-lists.md`](./design-hrm-profile-import-lists.md). CHAMS side: [`design-hrm-leave-attendance-masters.md`](./design-hrm-leave-attendance-masters.md)
(migrations `0052` / `0053`, applied by the owner before any load). Owner decisions of 2026-11-22 are marked (owner); every other rule is a **builder ruling / assumption**, also listed in
[`open-questions.md`](./open-questions.md).

## Intent and why
HR needs the legacy leave types, shifts, holiday calendar and the shift-per-department approvals in the new masters, so leave, rosters and attendance can later be built on them. `medi_hrm` stays the read-only archive.

## Goals
- Fill `leave_types`, `shifts`, `holidays`, `department_shifts` from `hrm_leave_type`, `hrm_shift_mast`, `hrm_yearly_holiday_list`, `hrm_department_shift_master`.
- Reviewable and repeatable like the other imports: read-only extract, dry run, `--apply`, verify; counts reconcile; exceptions go to an HR file.

## Non-goals / anti-goals
- (owner) Import **only what the CHAMS columns hold**. The legacy columns with no CHAMS column are listed once (below, in the runbook and at the end of every load run). No schema change, no new migration.
- No entitlements (`leave_entitlements`), no balances, no leave applications, no roster, no punch data.
- Anti-goals: a duplicate of a seeded leave type; an imported row changing something HR typed in the app; any value in logs, audit rows or tracked files.

## Constraints
SELECT-only on production through `assertSelectOnly`, `SET SESSION TRANSACTION READ ONLY`, `LEGACY_DB_*` never printed, row files only in git-ignored `database/ops/hr-import/private/`, counts only on screen.
**One transaction per master** (the department matrix: per department), one `audit_events` row (`IMPORT`, counts only) per master batch in the same transaction, default dry run, **idempotent through `legacy_id`**
(`leave_types`, `shifts`, `holidays`; the matrix through its primary key), a failure is reported and the run continues, in = loaded + skipped + rejected.
A dry run decides exactly like an apply (against an in-memory copy of what the campus holds, including the shifts it "would load" for the matrix) and starts no transaction.

## Approaches
- **A (chosen):** `extract-leave-masters` (all four masters, one pure plan module) -> `load-leave-masters --master <name|all>` -> `verify-leave-masters`; one loader core, as in the list import.
- B: one script pair per master. Rejected: four copies of the safety and reporting code, and the matrix needs the shifts' ids anyway.
- C: add legacy columns to keep the unmapped values. Rejected by the owner (no schema change).

## Design

**Leave types (`hrm_leave_type`).** Code = `lvetype_code` upper-cased, letters and digits only, at most 10 (a row with none: rejected `no_code`); name = `lvetype_desc` (100; empty -> the code, issue `name_from_code`).
For every legacy row, against the campus's leave types, in this order:
1. a CHAMS row already carries the `legacy_id` -> skipped `already_loaded`;
2. a CHAMS row with the **same code**, else the **same name** (case, spacing, punctuation ignored): if it has no legacy id yet -> **only `legacy_id` is stamped** (`stamped_by_code` / `stamped_by_name`); its flags, name and active state are untouched (this covers the seeded CL, AL, SL, LWP, ML, CNFL, WO, NFH, NO, OHP, SLP, SLW, ESI, CO);
   if it already carries another legacy id -> skipped `target_has_other_legacy_id` (two legacy rows for one CHAMS type: the lowest legacy id wins);
3. otherwise a new row, **inactive**, conservative defaults: `is_paid` derived only where plain (`is_lop = 1` -> 0; `is_lop = 0` and `is_leave = 1` -> 1; anything else 0), `half_day_allowed` = the legacy flag, `counts_for_weekly_off` 0, gender `ANY`, doctors only 0. These are listed in the report (`created_inactive`) for HR to review and switch on.
Legacy `status = 0` only matters for a new row, which is inactive anyway.

**Shifts (`hrm_shift_mast`).** Times: the TIME part only of the legacy datetimes (`TIME_FORMAT(TIME(col), '%H:%i')`).
- `kind`: no usable start **and** end time -> an off day: `WEEKLY_OFF` when the code is `WO` or the description says "weekly off", else `OTHER_OFF`. Both times and different -> `WORK`. One time only (`one_time_only`) or equal times (`same_start_end`) -> **rejected**: guessing would invent a shift.
- Off kinds drop every time and flag (the shift schema rule). `crosses_midnight` is **computed** (end before start); a legacy `shft_cross_day` that disagrees is reported `cross_flag_mismatch`, the times win.
- `night_off_flag = 1` on a WORK shift -> `is_night_shift = 1` (**assumption**); on an off day the flag is dropped. We never use it to make a shift an off shift.
- Break and the two punch windows follow the schema rules (break inside the shift, both times or neither, a window starts before it ends, a night shift may wrap). A violating **optional** value is dropped with an issue (`bad_break`, `bad_in_window`, `bad_out_window`); the shift still loads.
- Code = `shft_code` upper-cased, letters and digits, at most 20 (none: `S<legacy id>`, `code_from_id`). If the campus already has that code on another row (typed in the app, or an earlier legacy row with the same code) the new row takes **code + legacy id** (cut to 20; `created_code_suffixed`); if that is taken too, rejected `code_taken`. Names are not unique and are kept as they are (empty -> the code). Active = `shft_status` is not 0.

**Yearly holidays (`hrm_yearly_holiday_list`).** Date and name as they are (name 150); a missing name or a date that is not a real day between 2000-01-01 and 2100-12-31 -> rejected (`no_name`, `bad_date`).
**Type rule (documented default FESTIVAL):** a name naming a national day (republic day, independence day, Gandhi Jayanti, national holiday) -> `NATIONAL`; else a non-zero `special_type` -> `SPECIAL`; else `FESTIVAL`. `lvetype_slno` is **not** used: it says which leave type the day is booked under, not what kind of day it is.
Imported holidays have **no `holiday_organizations` row**, so they apply to all institutions (owner). The CHAMS key (campus, date, name) is never duplicated: a row whose date and name already exist (typed in the app, or a legacy duplicate) is skipped `exists_same_date_name` and never changed. `hld_year` is ignored (a differing year is flagged `year_mismatch`). Active = `hld_status` is not 0.

**Department shift matrix (`hrm_department_shift_master`).** `shft_code` is a JSON list; the extractor prints only its **shape** (counts of array / JSON text / text / number / null), and the reader accepts an array, JSON text, a lone value or a comma list. A reference is read as the legacy shift **code** first
(the column is named `shft_code`), then as the legacy shift **id** (`shft_slno`); an unknown reference is an issue (`unknown_shift`), a row with none known is rejected (`no_known_shift`).
Department rule (owner), through `structure-map.csv` written by `load-structure.mjs` (CHAMS departments have no `legacy_id` column; this file is where the structure import records legacy id -> CHAMS id, "merged" sections map to their department): the legacy **section's** CHAMS department when the structure import matched it
(only within the organizations of the legacy department), otherwise the legacy **department's** CHAMS department; a legacy department used by two branches has two CHAMS departments and the matrix goes to both. Rows matching neither -> skipped `unmatched_department` and listed in the report (`dept N sect M`), not loaded; a department outside the campus -> `department_not_in_campus`.
Loading is **additive**: pairs are inserted only when missing (primary key), nothing HR approved is ever removed. One transaction per department; units counted in the balance are departments (plus the unmatched / rejected legacy rows). Shifts that were not loaded (rejected or skipped) -> issue `shift_not_loaded`; none loaded -> skipped `no_shift_loaded`.

**Legacy columns not imported (no CHAMS column).**
- `hrm_leave_type`: `is_holiday`, `is_leave`, `common_leave`, anything else (`is_lop` only decides `is_paid` of a NEW type).
- `hrm_shift_mast`: `shft_cross_day` (recomputed), anything else.
- `hrm_yearly_holiday_list`: `lvetype_slno`, `hld_year`, `special_type` (only picks the type); no institution column.
- `hrm_department_shift_master`: `dept_shift_Slno`, anything else.

**Files** (all in `database/ops/hr-import/private/`): `leave-master-plans.jsonl`, `leave-master-exceptions.csv` (master, legacy_id, code), `leave-master-load-report.csv` (master, legacy_id, chams_id, code, result, reason, issues, detail).
Scripts: `scripts/hr-import/extract-leave-masters.mjs`, `load-leave-masters.mjs [--dry-run|--apply] [--master leave_types|shifts|holidays|department_shifts|all] [--limit N] [--campus <code>] [--dir <folder>]`, `verify-leave-masters.mjs`; loader core `scripts/hr-import/leave-masters-load-core.mjs`.
Pure modules: `src/features/leave-attendance-import/leave-master-queries.js`, `leave-master-plan.js`.

## Left to the builder
Column layouts of the files, exact issue-code wording, fixtures. Anything needing a new column or table goes back to the owner.

## Tests and gates
Tests written, run only when the owner approves. `--apply` only after the dry run was shown and approved. Lint and build before finishing.
