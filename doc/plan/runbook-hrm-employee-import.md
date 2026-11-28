# Runbook — HRM employee import (InteliQo → CHAMS)

Status: **written 2026-11-21, not yet rehearsed.** Plan: [`plan-hrm-employee-import.md`](./plan-hrm-employee-import.md). Migration standard §6: map → cleanse and reconcile in staging → rehearse with a rollback plan → phased cutover with a declared source of truth.

## Where the data comes from (owner, 2026-11-21)
The `medi_hrm` database this development server holds is a **copy** of the live InteliQo database, which runs on another **production server**. The plan is to build everything here, then migrate from the production server to this server at go-live. So:
- Everything run before cutover is a **rehearsal** against the copy. Loads into this development `chams` database can be wiped and repeated.
- At **cutover** the extract is run again against the **live production** `medi_hrm` (read-only account, `LEGACY_DB_*` in `.env` pointed at it), then load, then verify. The copy goes stale: people who joined, left or renewed after the copy was taken appear as new blocked/rehire cases and HR must answer them.
- HR's decision files are keyed by `em_id`, so answers about existing people stay valid between the copy and production; check the new extract for people they do not cover.
- Test and dev data in this database (for example the dev test employee and its document) are cleared before the real load; the loader refuses `--apply` while any employee exists that the import did not create.

## What gets moved
Persons (name, mobile, e-mail), employments (Emp ID = legacy `em_id`), terms (Emp No = legacy `em_no`, every older number kept in `legacy_employee_numbers`), placement (organization / department / section / designation), category, staff group, probation. Everything else stays in `medi_hrm` (the archive) until its own slice. No salary, bank, identity numbers or personal details are copied.

## Files and who owns them
| File (in `database/ops/hr-import/`) | Owner | Content |
| --- | --- | --- |
| `org-map.csv` | owner (done 2026-11-21) | TMCH→TMH, TDCH→TDC, TNC→TNC, TMC→TMEDC, TSSH→QSS |
| `structure-*.review.csv` | HR / owner | departments, sections, designations per organization (names, keep / drop) |
| `structure-map.csv` | produced by `load-structure --apply` | legacy id → CHAMS id |
| `private/employee-plans.jsonl`, `blocking.csv`, `skipped.csv`, `rehire-decisions.template.csv` | produced by `extract-employees` | **personal data, git-ignored** |
| `private/chain-decisions.csv` | **HR** | an answer for each blocked person: `em_id, seq, em_no, stage, term_start, term_end` |
| `private/rehire-decisions.csv` | **HR** | the template with `decision` filled: `same person` / `different people` |

## Before the day
1. **HR answers** `blocking.csv` (203 people at the first extraction: 167 overlaps over 31 days, 15 gaps over a year, 25 marked active although a resignation date exists) as `chain-decisions.csv`, and `rehire-decisions.template.csv` (117 groups) as `rehire-decisions.csv`. Re-run `extract-employees` (it never overwrites the decision files); the blocked count must be 0 or each remaining person consciously accepted as "not imported yet".
2. **Review the structure** files and approve; run `load-structure --dry-run`, then `--apply`.
3. **Migrations** `0042` to `0045` applied and `db:seed` run on the target database.
4. **Remove the dev test employee** (it would collide with legacy numbers). `load-employees --apply` refuses to run while any employee exists that the import did not create.
5. Back up the target database and **test the restore**.

## Rehearsal (on a restored copy of the real CHAMS database)
1. Fresh `extract-employees` from the current `medi_hrm` (read-only).
2. `load-employees --dry-run`, then `--em-id N` for five hand-picked people (a permanent, a renewed contract, a converted one, a trainee who became a contract employee, a person who left), then `--limit 200`, then everything. Each step only after the previous output was read.
3. `verify-employees`: every line `ok`, sample of 50 with no field mismatch, `VERIFIED`. HR opens ten people in the app and compares them with InteliQo.
4. Record the timing (people per minute) and every failure code in `load-report.csv`.

## Cutover
1. **Freeze:** HR stops editing employees in InteliQo at an agreed time. Anything changed later is re-extracted and re-applied (the loader is repeatable; a person already loaded is skipped; a row edited in CHAMS is never overwritten) or typed in CHAMS by hand.
2. Back up the CHAMS database.
3. Fresh `extract-employees`, then `load-employees --apply`, then `verify-employees`.
4. If `VERIFIED`: **declare CHAMS the source of truth** for employee identity and employment; InteliQo is read-only from now on.
5. Announce; the next Emp IDs and Emp Nos are issued by CHAMS above the legacy maxima (the loader sets both sequences).

## Rollback
Nothing else writes to the employee tables during the cutover, so the rollback is: **restore the backup taken in step 2 of the cutover** and re-open InteliQo. After go-live, a wrong import is corrected forward (fix the data in CHAMS, or fix the plan and re-run: nothing existing is overwritten, so a bad person is corrected by hand or by restoring in a maintenance window).

## After cutover
InteliQo stays read-only as the archive until the personal-details, qualification and sensitive-data slices have imported what it still holds. Attendance, duty plans, wages and leave use `legacy_employee_numbers` to attach old rows to the right term by date.

## Known data quality (first extraction, 2026-11-21)
4,899 people planned, none skipped. Informational flags: 2,028 joining dates after the first recorded activity (the employment is started at the first activity), 1,046 left without a clear reason (OTHER) and 360 left without any end date (the joining date is used and flagged), 374 retirement dates before joining (ignored), 714 probation categories mapped to Contract/Permanent by whether a contract record exists, 64 overlaps trimmed automatically (≤ 31 days), 40 earlier terms whose category was inferred, 3 invalid mobile numbers (stored empty).
