# HRM Leave and Attendance Masters Import Implementation Plan

> Repo overrides (CLAUDE.md): no `git add` / `git commit`; tests are written and run only when the owner says so; gates run by the builder: `npm run lint`, `NODE_ENV=production npm run build`.

**Goal:** Fill `leave_types`, `shifts`, `holidays` and `department_shifts` from `hrm_leave_type`, `hrm_shift_mast`, `hrm_yearly_holiday_list` and `hrm_department_shift_master`.
**Spec:** [`design-hrm-leave-masters-import.md`](./design-hrm-leave-masters-import.md). **Pattern:** `extract-lists.mjs`, `load-lists.mjs`, `list-load-core.mjs`, `verify-lists.mjs`, `src/features/profile/import/list-plan.js`.
**Run:** [`runbook-hrm-leave-masters-import.md`](./runbook-hrm-leave-masters-import.md).

## Global constraints
SELECT-only on production (`assertSelectOnly`, READ ONLY session); private output only in `database/ops/hr-import/private/`; one transaction per master (matrix: per department); audit row per master batch (counts only);
dry run by default; idempotent by `legacy_id`; no schema change; only what the CHAMS columns hold; balanced counts; a seeded leave type is stamped, never duplicated.

## Tasks
- [x] **Task 1 - Queries and pure plan module.** `src/features/leave-attendance-import/leave-master-queries.js`, `leave-master-plan.js` (plans, leave-type decision, shift code choice, holiday type rule, matrix parsing and department resolution). Test: `test/leave-master-plan.test.js`.
- [x] **Task 2 - Extractor.** `scripts/hr-import/extract-leave-masters.mjs` (read-only; counts and the shape of the shift column only).
- [x] **Task 3 - Loader core and script.** `scripts/hr-import/leave-masters-load-core.mjs`, `load-leave-masters.mjs`. Test: `integration/leave-masters-import.test.js`.
- [x] **Task 4 - Verify script.** `scripts/hr-import/verify-leave-masters.mjs`.
- [x] **Task 5 - Docs, Version.MD, phase checklist, open questions.**
- [ ] **Owner:** review the design assumptions (open-questions "Leave masters import"), approve the test runs, then the dry run against the snapshot.

## Review focus
1. A seeded leave type matched by code or name: only `legacy_id` written; no duplicate; a second legacy row for the same type skipped. 2. WORK shift needs both times; off kinds drop times; bad optional break/window dropped, not the shift.
3. A typed holiday / shift with the same date+name / code is never changed or duplicated. 4. The matrix resolves section -> child department, else department; unmatched rows listed, nothing invented.
5. Re-run changes nothing; dry run writes nothing; counts balance; audit rows hold counts only.

## Tests
Written, not run: `npx vitest run src/features/leave-attendance-import/test` (unit) and `npx vitest run -c vitest.integration.config.mjs src/features/leave-attendance-import/integration` (needs MySQL; use `npm run test:integration`).
