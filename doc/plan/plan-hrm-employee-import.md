# HRM Employee Data Import Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> **Repo overrides (CLAUDE.md beat the generic workflow):** the user commits manually, so there are **no `git add` / `git commit` steps**. Tests are written, and run only when the user says so (`npm run test:all`; the Turbopack build fails here on the Google-font module, so e2e runs through a temporary webpack config). Gates you run yourself: `npm run lint`, `NODE_ENV=production npx next build --webpack`. **Migrations are written, shown to the user, and never applied without a go-ahead.** `--apply` of any load script runs only after its dry run was shown and approved.

**Goal:** Move the people of the old InteliQo HRM (`medi_hrm`, 4,899 employees) into CHAMS as persons, employments (Emp ID), terms (Emp No) with their placement, category and probation, keeping every legacy number, with a reviewed, repeatable, reconcilable import.

**Architecture:** Read-only extraction of `medi_hrm` → a **pure planning module** turns each legacy person into one plan (person, employment, ordered terms, placement, probation, number map, issues) → exceptions go to HR as CSVs and their answers come back as decision files → a loader writes one transaction per person with the legacy numbers as explicit values, sets both sequences above the maximum, and prints a reconciliation. Same shape as the Wave 1 lookup import (`extract` → review files → `load --dry-run` → `--apply`).

**Tech Stack:** Node ≥ 24 scripts (`mysql2`, no new package), the existing `hr-master` cleaning/CSV/SQL-guard modules, `chain.js` from Wave 2, vitest.

**Spec:** [`design-hrm-masters-and-numbering.md`](./design-hrm-masters-and-numbering.md) ("Migration plan for numbers", decisions 1–8) and [`Memory.md`](./Memory.md) §5, §10–11 and the Wave 2 notes. Migration standard: `doc/database/migration-standard.md` §6 (map → cleanse and reconcile in staging → rehearse with rollback → phased cutover with a declared source of truth).

## Owner answers (2026-11-21)

1. Branch → organization: **TMCH → TMH, TDCH → TDC, TNC → TNC, TMC → TMEDC (Travancore Medical College), TSSH → QSS (Quilon Super Speciality).** Put these in `org-map.csv`.
2. Scope: the owner wants **complete employee records**. This plan stays the **core import** (identity, employment, terms, placement, category, probation). The remaining sections of the record (personal details, address, qualifications, experience, family, languages, registrations, statutory numbers, bank, salary) are built and imported by **section slices that follow it**, each with its own design: see `Memory.md` ("Complete employee record").
3. Import all 2,772 left employees as ended employments: **yes**.
4. Delete the dev test employee before the first apply: **yes**.
5. Rehires merged only on HR's explicit decision: **yes**.

## Decisions I needed from you before Task 4 (my proposal in bold; answered above)

1. **Branch → organization.** `medi_hrm` branches: TMCH 4,764 people, TMC 72, TDCH 47, TNC 15, TSSH 1. CHAMS organizations: TMH, TDC, TMEDC, QSS, TPC, TNC, TAHS, TAHC. **TMCH → TMH, TDCH → TDC, TNC → TNC.** TMC and TSSH have no obvious match: **you name them** (TMC → TMEDC? TSSH → QSS?). The answer goes into `org-map.csv` (Task 1); the import refuses to run without it.
2. **Scope of this slice.** CHAMS can hold today only: person (name, mobile, email), employment, terms, placement (organization/department/designation), category, staff group, probation. **Import exactly these.** Everything else in `hrm_emp_master` and its satellites (gender, date of birth, address, PIN, religion, blood group, qualifications, experience, family, languages, statutory numbers, bank, salary, shift, leave, OT) has no CHAMS table yet: it **stays in `medi_hrm` (kept read-only as the archive)** and is imported by the later slices that create those tables. §"Legacy fields: where each goes" lists every column.
3. **Left employees.** 2,772 of the 4,899 are inactive. **Import them all** as ended employments (history, experience and later attendance need them); they get no ACTIVE term.
4. **The existing test employee** (Emp ID 1 / Emp No 1 in the dev database) collides with legacy numbers 1 and 1. **Delete the test employees, persons and their assignments before the first apply** (owner said they are test data). The five sample departments and six designations stay; the loader merges legacy names into them by normalized name.
5. **Consultants.** The category "CONSULTAION" has 0 people; consultants are out of HRM scope. **Nothing is imported for it.**
6. **Rehires.** 117 name + date-of-birth groups (237 people). **No automatic merge:** HR marks each group `same person` or `different people` in `rehire-decisions.csv`; only `same person` links the employments to one `persons` row. Twins and namesakes stay separate.

## Global Constraints

- **Source is production:** `SELECT`/`SHOW` only, through `assertSelectOnly`, `SET SESSION TRANSACTION READ ONLY`, `LEGACY_DB_*` from `.env`, never printed. No other database on the server is touched.
- **Personal data never goes into a tracked file, a log line, an audit row or a CSV outside `database/ops/hr-import/private/`** (git-ignored; scripts refuse to run otherwise). Console output is counts only. Audit events for the import hold counts, never names.
- **Legacy numbers are kept:** `employments.emp_id = em_id`, `employees.employee_no = em_no` (and every older `em_no` is recorded in the number map). Written through the loader's privileged path, never typed in the app; both sequences are then set to `MAX(...)` so the system issues the next ones above them.
- Every write is inside `withTransaction`-style batches **per person**: a person either loads completely or not at all; a failure is reported and the run continues; a second run finishes the rest.
- Idempotent without new key columns: a person is found through `employments.emp_id`, a term through `employees.employee_no` (unique per campus). A second `--apply` changes nothing; a row edited in the app (`updated_by IS NOT NULL`) is never overwritten (the Wave 1 rule).
- Nothing is invented: when the source does not say (an old term's category, a leaving reason), the plan records an **issue**, uses the documented default and lists it for HR.
- Schema change needs approval: migration `0045` (number map) is shown first.

## Review Focus

Failure modes the migration implies that no happy path covers (each gets a test in the named task):

1. **A run that dies halfway, or is run twice:** nobody half-loaded, nothing duplicated, counts still reconcile (`in = loaded + skipped + rejected`). → Task 6.
2. **Number collisions:** two legacy people with the same `em_no`, an `em_no` above 2^31, legacy numbers colliding with test data or with an Emp ID/Emp No already issued, and the sequences ending above the maximum so the next issued number is new. → Task 4, 6.
3. **Wrong merges and wrong splits of people:** twins with the same name and date of birth stay separate without a decision; a "same person" decision whose two employments overlap in time is refused. → Task 4, 6.
4. **Status that contradicts itself:** `em_status = 1` with a resign date, `em_status = 0` without one, a joining date in the future or after the leaving date, a contract end before its start, a retirement date before the joining date. Each becomes an issue, never a silently wrong active/left flag. → Task 4.
5. **Personal data hygiene and messy text:** mobile numbers that are not 7-20 digits (stored empty + issue, the person still loads), e-mails that are not e-mails, names with Malayalam, double spaces, all capitals, trailing dots; nothing personal in logs or audit. → Task 4, 5, 6.

## File Structure

```
database/migrations/0045_create_legacy_employee_numbers.sql      number map (needs approval)
src/features/employee/import/employee-plan.js     pure: one legacy person -> plan + issues   (extends chain.js)
src/features/employee/import/employee-map.js      pure: category/stage/status/end-reason mapping tables
src/features/hr-master/import/structure-map.js    pure: legacy department/section/designation -> CHAMS per organization
scripts/hr-import/extract-structure.mjs           read-only: departments, sections, designations per branch -> review CSVs
scripts/hr-import/load-structure.mjs             review CSVs -> CHAMS departments / designations (dry-run | apply)
scripts/hr-import/extract-employees.mjs          read-only: plans + exception/decision templates -> private/
scripts/hr-import/load-employees.mjs             plans + decisions -> CHAMS (dry-run | apply | --em-id | --limit)
scripts/hr-import/verify-employees.mjs           source vs CHAMS reconciliation, read-only
doc/plan/runbook-hrm-employee-import.md          rehearsal, cutover, rollback
```
Inputs the owner/HR provide in `database/ops/hr-import/` (structure, not personal) and `private/` (personal): `org-map.csv`, `*.review.csv` (structure), `chain-decisions.csv`, `rehire-decisions.csv`.

## Legacy fields: where each goes

| Legacy (hrm_emp_master and satellites) | This slice | Later |
| --- | --- | --- |
| `em_id`, `em_no`, `em_name`, `em_mobile`, `em_email` | Emp ID, Emp No, `persons` name / mobile / e-mail | — |
| `em_doj`, `actual_doj`, `em_status`, `resign_*`, `unauthorised_absent_*`, `hrm_inactive_employee_details` | employment start / end / end reason, term status | — |
| `em_category`, contract/log tables, `em_prob_end_date`, `em_conf_end_date`, `probation_status`, `em_contract_end_date` | category, term dates, probation | — |
| `em_branch`, `em_department`, `em_dept_section`, `em_designation`, `em_institution_type` | organization, placement, staff group | department history (`hrm_emp_company_log`) |
| `em_gender`, `em_dob`, `em_salutation`, address / PIN / region fields, `hrm_religion`, `blood_slno`, `em_phone` | — stays in `medi_hrm` | personal-details slice |
| `hrm_emp_qual`, `hrm_emp_exp`, `hrm_emp_family_details`, `hrm_emp_languages_known`, `nmc_regno`, registration | — | qualification / experience slices |
| PF/ESI/PAN/Aadhaar/passport/licence, bank, salary (`gross_salary`, `hrm_emp_earn_deduction`, wage log) | — **never copied until the sensitive tables and their rights exist** (CLAUDE.md rule 3) | sensitive-data slice (`HR.SENSITIVE`, `PAYROLL`) |
| shift, duty plan, punch, leave, OT, appraisal, training, due clearance, logins (`hrm_employee`) | — | their own modules |

---

### Task 1: Organization map and the structure extract

**Files:** Create `src/features/hr-master/import/structure-map.js`, `scripts/hr-import/extract-structure.mjs`; Test `src/features/hr-master/test/structure-map.test.js`.

**Interfaces — Produces:**
- `parseOrgMap(rows: {branch, organization_code}[], knownOrganizationCodes: string[]): { byBranch: Map<string,string>, problems: string[] }` — every legacy branch used by an employee must map to a known CHAMS organization code; problems list unknown codes and unmapped branches (`TMC`, `TSSH` until the owner answers).
- `planStructure(employees: {branch, deptId, deptName, sectId, sectName, desgId, desgName}[], orgByBranch: Map): { departments: {orgCode, key, name, legacyDeptIds[]}[], sections: {orgCode, deptKey, key, name, legacySectIds[]}[], designations: {orgCode, key, name, legacyDesgIds[]}[] }` — one CHAMS department per (organization, normalized department name), one section (a child department) per (organization, department, normalized section name), one designation per (organization, normalized designation name); names cleaned with `proposeName`; the same legacy department used by two branches becomes two CHAMS departments. Only structure that an imported employee uses is planned.
- `scripts/hr-import/extract-structure.mjs` (read-only, same safety as `extract.mjs`, refuses to overwrite review files without `--force`): writes `database/ops/hr-import/departments.review.csv`, `sections.review.csv`, `designations.review.csv` (columns: `org, original, proposed, used_by, action, note`; action `keep` / `merge:<row>` / `review`) and a `org-map.csv` template (`branch, organization_code`) with the TMCH/TDCH/TNC proposals filled in and TMC/TSSH empty.

- [ ] **Step 1: Write `structure-map.test.js` (do not run):** `parseOrgMap` accepts a complete map, reports an unknown code, an empty code and a branch that employees use but the map lacks; `planStructure` makes two departments for one legacy department used in two branches, one department when two legacy ids have the same normalized name in one branch, sections as children of the right department, designations per organization, ignores structure no employee uses, proper-cases ("NURSING" → "Nursing"), and keeps Malayalam names.
- [ ] **Step 2: Implement** both pure functions and the extract script (aggregate `hrm_emp_master` by branch/department/section/designation in SQL; names from `hrm_department`, `hrm_dept_section`, `designation`).
- [ ] **Step 3: Verify** `npm run lint`. Then run the extract once (read-only) and give the user the counts (departments/sections/designations per organization) and the two empty rows of `org-map.csv` to fill.

---

### Task 2: Load the organization structure

**Files:** Create `scripts/hr-import/load-structure.mjs`; Test `src/features/hr-master/test/structure-load.test.js` (pure planning part), `src/features/hr-master/integration/structure-load.test.js`.

**Interfaces:** `buildStructureLoad(planned, existing: {departments: {id, organization_id, parent_department_id, name}[], designations: {id, organization_id, name}[]}): { departmentInserts, sectionInserts, designationInserts, matched: Map<key, existingId>, skips }` (pure, in `structure-map.js`) — matches by organization + normalized name (`dedupeKey`), so the five sample departments and six designations are reused when a legacy name equals them. `load-structure.mjs [--dry-run|--apply]`: codes come from `sequenceService`-equivalent SQL on `document_sequences` (`DEPARTMENT` → `DEP0001…`, `DESIGNATION` → `DES0001…`, same format as `database/seed.js`), one transaction per organization, audit event per organization (counts only); writes `database/ops/hr-import/structure-map.csv` (`legacy_kind, legacy_id, organization_code, chams_id`) that the employee loader reads.

- [ ] **Step 1: Write tests (do not run):** the pure part (reuse by normalized name across case/spacing/punctuation; same name in two organizations = two rows; a section whose department is new is inserted after it; codes never repeat); integration (a second `--apply` inserts nothing; `structure-map.csv` has one row per legacy id; a department name already in the organization is reused, not duplicated).
- [ ] **Step 2: Implement.** Shown dry-run counts first; `--apply` only after the user approves.
- [ ] **Step 3: Verify** `npm run lint`; hand the user the commands.

---

### Task 3: Migration 0045 — the legacy number map

**Files:** Create `database/migrations/0045_create_legacy_employee_numbers.sql`; Test `src/features/employee/integration/legacy-employee-numbers.test.js`.

**Interfaces — Produces:** `legacy_employee_numbers(id, campus_id, legacy_em_id BIGINT UNSIGNED, legacy_em_no BIGINT UNSIGNED, employee_id BIGINT UNSIGNED NULL FK employees, first_seen DATE NULL, last_seen DATE NULL, evidence VARCHAR(120) NOT NULL, created_at)`; `UNIQUE (campus_id, legacy_em_id, legacy_em_no)`; index `(campus_id, legacy_em_no)`. One row for **every** number a person ever had in InteliQo, including those that became a term (`employee_id` set) and those that could not be placed (`employee_id NULL`, evidence says why). Later slices (attendance, duty plans, wages) use it to attach old rows to the right term. No personal data in it.

- [ ] **Step 1: Write the integration test (do not run):** table exists; the same (person, number) twice fails; `employee_id` may be NULL; a non-existent `employee_id` fails the FK.
- [ ] **Step 2: Write the migration** with a header comment (what/why/tables).
- [ ] **Step 3: GATE — show the migration to the user and wait.** `npm run lint`.

---

### Task 4: The planning module (pure)

**Files:** Create `src/features/employee/import/employee-map.js`, `employee-plan.js`; Test `test/employee-map.test.js`, `test/employee-plan.test.js`.

**Interfaces — `employee-map.js` (data + tiny functions):**
- `categoryRule(legacyCategoryId, { hasContractRecord }): { stage, categoryName, probationApplies } | { excluded: true, reason }` — 1 and 12 → Permanent; 2, 3, 7 → Contract; 4, 8, 9 (probation categories) → Contract when the person has a contract record, otherwise Permanent (both flagged `probation_stage_inferred`); 5 → Apprentice - NATS; 6 and 10 → Trainee; 11 → excluded (`consultancy`); unknown id → issue `unknown_category`.
- `endReasonFor({ resignStatus, unauthorisedAbsent, retirementDate, resignDate }): "RESIGNED" | "ABSCONDED" | "RETIRED" | "OTHER"` — unauthorised absence → ABSCONDED; resign status → RESIGNED; otherwise retirement date on or before the end date → RETIRED; else OTHER (issue `end_reason_unknown`).
- `cleanMobile(raw): string | null` (7–20 digits with optional leading `+`/spaces, else null + issue), `cleanEmail(raw): string | null`.

**Interfaces — `employee-plan.js`:**
- `planEmployee(source, decisions, today): { skip?: reason, plan?: Plan, issues: string[] }` where `source = { master, contracts, logs, activity, inactive }` (one person, as read) and `decisions = { chain: CorrectedTerm[] | null }`. `Plan = { person: {fullName, mobileNo, email}, employment: {empId, startedOn, endedOn, endReason}, terms: Term[], numbers: {legacyEmNo, employeeNoAssigned: boolean, evidence}[] }`, `Term = { employeeNo, stage, categoryName, termStart, termEnd, status: "ACTIVE" | "CLOSED" | "LEFT", closedReason, previousIndex, placement: {branch, deptId, sectId, desgId, staffGroupLegacyId}, probation: {startedOn, confirmedOn} | null }`.
- **Chain rules** (turn `buildChain` output into terms; each automatic fix adds an issue code, anything else blocks and goes to HR):
  R1 overlap of ≤ 31 days between two consecutive numbers → end the earlier term the day before the next starts (`overlap_trimmed`); R2 a number seen only in daily data, with its own date range, becomes a term (`term_from_activity`); R3 gap of 1–365 days between terms stays a gap (a person can be re-engaged); R4 blocking (needs a `chain-decisions.csv` row): overlap > 31 days, gap > 365 days, `number_only_in_activity` with an unusable date range, a current number with no date at all.
- **Term shape:** terms are the chain's numbers in order; the **last** is the current one and carries the legacy category; earlier terms get stage `CONTRACT` when the number appears in `contracts`, else `TRAINEE` when it is the first term of a person whose current category is Contract/Permanent and its length is ≤ 12 months, else `CONTRACT` (flag `earlier_term_category_inferred`); every earlier term is `CLOSED` (`RENEWED` into a same-stage next term, `CONVERTED` into Permanent, `COMPLETED` after a Trainee/NATS); the last is `ACTIVE` when `em_status = 1`, otherwise `LEFT` with the employment's end date (from `hrm_inactive_employee_details` / `resign_date`, else the last activity date, else issue `end_date_missing`).
- **Probation:** a Contract/Permanent term that starts a person's employment (or follows Trainee/NATS) and is still within `probation_days` of `today` (or has `probation_status = 1` and `em_prob_end_date ≥ today`) gets `{ startedOn: termStart, confirmedOn: null }`; one whose `em_conf_end_date` has passed gets `confirmedOn = em_conf_end_date`; others get none.
- **Consistency issues** (never silent): `status_active_but_resigned`, `status_left_without_date`, `doj_in_future`, `doj_after_end`, `contract_end_before_start`, `retirement_before_joining`, `duplicate_em_no_in_source`, `mobile_invalid`, `email_invalid`, `name_empty`.

- [ ] **Step 1: Write `employee-map.test.js` (do not run):** every category id 1–12 with and without a contract record (the exact mapping above), unknown id, `endReasonFor` for each branch, `cleanMobile` ("98470 12345" ok, "123" null, "+91 98470 12345" ok, letters null, 12-digit legacy values ok, `null`/blank null), `cleanEmail` ("a@b.co" ok, "a@" null, upper case kept, trailing spaces trimmed).
- [ ] **Step 2: Write `employee-plan.test.js` (do not run), table-driven with plain objects:** a permanent employee with one number (one ACTIVE term, probation none); a contract renewed twice (three terms, first two CLOSED/RENEWED, last ACTIVE); contract → permanent (CLOSED/CONVERTED, no probation on the permanent term); trainee → contract; a person who left (last term LEFT, employment ended with the right reason and date); R1 overlap of 10 days trimmed and flagged, overlap of 40 days blocks, a 400-day gap blocks, a decision row replaces the chain; each consistency issue (Review Focus 4) with its exact code; a status-active person with a resign date is **not** loaded as active (blocks with `status_active_but_resigned`); category 11 skipped; a name with Malayalam letters and double spaces cleaned; an invalid mobile stores `null` and still plans the person (Review Focus 5); two sources claiming the same `em_no` (Review Focus 2); `today` is injected, never read from the clock.
- [ ] **Step 3: Implement** the two modules (plain functions, no I/O, `today` as an argument).
- [ ] **Step 4: Verify** `npm run lint`; hand the user the vitest command.

---

### Task 5: Extract the employee plans (read-only)

**Files:** Create `scripts/hr-import/extract-employees.mjs`; Test `src/features/employee/test/extract-employees-sql.test.js` (the SQL is built from fixed identifiers; tested through `assertSelectOnly`).

**Interfaces — Produces** (all in `database/ops/hr-import/private/`, git-ignored; the script refuses to run otherwise and refuses to overwrite existing decision files): `employee-plans.jsonl` (one `Plan` per line, with issues), `blocking.csv` (`em_id, issue, details, em_no_chain` — the template HR fills as `chain-decisions.csv`: `em_id, seq, em_no, stage, term_start, term_end`), `rehire-decisions.template.csv` (`group, em_id, em_no, decision` — `same person` / `different people`), `skipped.csv` (`em_id, reason`), and a printed summary of **counts only** (planned, skipped, blocked, per issue code, per organization, active / left).
Reuses `chain-report.mjs` queries (contracts, logs, per-number activity) and adds the master columns of this slice, `hrm_inactive_employee_details`, the structure map, `org-map.csv`; refuses to run when `org-map.csv` lacks a used branch or `structure-map.csv` lacks a used department.

- [ ] **Step 1: Write the test (do not run):** every statement the script can build passes `assertSelectOnly`; a statement with a write keyword is refused; identifiers come only from the fixed lists.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Verify** `npm run lint`. Run it once read-only and report: people planned / skipped / blocked, issue counts, how many HR decisions are needed (my estimate from the chain report: ~270 blocking people, ~117 rehire groups). **Then stop: HR returns `chain-decisions.csv` and `rehire-decisions.csv`.**

---

### Task 6: The employee loader

**Files:** Create `scripts/hr-import/load-employees.mjs`, `src/features/employee/import/employee-load.js` (pure: plan + existing + decisions → ordered SQL steps); Test `test/employee-load.test.js`, `integration/employee-load.test.js`.

**Interfaces:** `buildPersonLoad(plan, existing: {employmentByEmpId, termByEmployeeNo, personIdByEmpId}, rehire: {personKeyByEmpId}): { steps: Step[], skips: string[], conflicts: string[] }` (pure) where a `Step` is one of `insertPerson | insertEmployment | insertTerm | insertAssignment | insertProbation | insertNumberMap | updateNothing`. CLI `node scripts/hr-import/load-employees.mjs [--dry-run|--apply] [--em-id N] [--limit N] [--dir <folder>]`:
- Refuses (exit 1) when: `org-map.csv` / `structure-map.csv` are incomplete, unresolved **blocking** plans remain without a decision, the test employees still exist (`employees.employee_no < 1000000` rows created by the app, shown to the user, not deleted by this script), or `private/` is not git-ignored.
- Per person, one transaction: person (new, or the shared person of a confirmed rehire group), employment with the **legacy `emp_id`**, each term with the **legacy `employee_no`** (older numbers that became terms use their own `em_no`; terms that could not be placed only go in the map), the assignment (organization/department/designation from `structure-map.csv`, effective from the term start), the probation row, the number-map rows, `staff_group_id` from the Wave 1 staff groups (by legacy id), `previous_employee_id` chain, `joined_on`.
- After all people: set `document_sequences` `EMP_ID` and `EMPLOYEE` to `MAX(emp_id)` / `MAX(employee_no)` of the campus; one audit event per 500 people (counts only).
- Prints per organization: `in = loaded + skipped(already there) + rejected + blocked`, and `--dry-run` prints the same without writing. A failing person is rolled back and listed in `load-report.csv` (`em_id, result, reason`, no names).

- [ ] **Step 1: Write `employee-load.test.js` (do not run):** one-term, three-term and left-person step lists in the right order; a confirmed rehire group shares one person and has two employments; an unconfirmed group makes two persons; an existing employment with the same `emp_id` is skipped, and a changed plan for an existing term (same `employee_no`, different category) is a **conflict** reported, never an overwrite; a row with `updated_by` set is untouched; a term whose number is already used by another person is a conflict; legacy numbers above 2^31 are kept as numbers.
- [ ] **Step 2: Write `integration/employee-load.test.js` (do not run), against the test database with 40 synthetic plans (no real data):** apply loads all; **a second apply changes nothing** and the counts reconcile (Review Focus 1); a person made to fail at the third insert leaves **no** person, employment, term, assignment or map row, and the run still loads the others; a re-run then loads the failed person once the cause is fixed; sequences end at the maximum and the next `employmentService.openNewEmployment` issues max + 1 (Review Focus 2); one ACTIVE term per employment holds for everyone; a "same person" decision with overlapping employments is refused (Review Focus 3); nothing personal appears in the audit events.
- [ ] **Step 3: Implement.** First against the dev database with `--em-id` on five hand-picked people (one of each shape) and the dry run shown to the user; then `--limit 200`; then everything — each step only after the user says go.
- [ ] **Step 4: Verify** `npm run lint`; hand the user the commands.

---

### Task 7: Reconciliation

**Files:** Create `scripts/hr-import/verify-employees.mjs`; Test `src/features/employee/test/verify-employees.test.js` (the pure comparison).

**Interfaces:** `compareCounts(source, target): { ok: boolean, lines: string[] }` (pure). The script (read-only on both sides) checks and prints, counts only: people in source = employments in CHAMS (+ merged rehires accounted for) and by organization; active in source = ACTIVE terms; left in source = ended employments; every `em_no` of the current numbers exists once; every legacy number is in `legacy_employee_numbers`; no employment has two ACTIVE terms; no ACTIVE term for an ended employment; every term has a placement and a category; the sequences are ≥ the maxima; plus a **sample of 50 random people** printed as `em_id` only, with field-by-field equality computed in code (name, mobile, e-mail, branch → organization, department, designation, category, dates) and a mismatch count per field.

- [ ] **Step 1: Write the test (do not run):** equal counts → ok; a missing person, a duplicate number, an active-but-ended mismatch and a sequence below the maximum each produce a named failing line.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Verify** `npm run lint`; run after each apply and give the user the output.

---

### Task 8: Runbook, close-out and review

**Files:** Create `doc/plan/runbook-hrm-employee-import.md`; Modify `Version.MD`, `doc/plan/phase-1-platform-foundation.md`, `doc/plan/open-questions.md`, `doc/plan/Memory.md`.

- [ ] **Step 1: Write the runbook:** (1) freeze: who stops editing InteliQo, when, and how a late change is handled (re-extract and re-apply: the loader is repeatable and never overwrites app edits); (2) backup of `chams` and a restore test; (3) **rehearsal** on a restored copy of the production CHAMS database with a fresh extract, timing, `verify-employees` output signed off by HR; (4) cutover order: structure → employees → verify → sequences → switch the declared **source of truth** to CHAMS; (5) rollback: restore the backup (nothing else writes during cutover) and re-open InteliQo; (6) after cutover: InteliQo stays read-only as the archive until the personal-details, qualification and sensitive slices have imported what it still holds; (7) what HR must have decided before the day (`org-map.csv`, `chain-decisions.csv`, `rehire-decisions.csv`).
- [ ] **Step 2: Update the docs** (Version.MD entry, checklist, open-questions rows for every default taken above, Memory.md).
- [ ] **Step 3: Final gates** `npm run lint`, `NODE_ENV=production npx next build --webpack`.
- [ ] **Step 4: One fresh whole-change reviewer** (most capable model) with this plan, its Review Focus and the rulings; fix Critical/Important in one pass with tests; defer Minors in `Memory.md`.
- [ ] **Step 5: Hand over** what was added, the commands, the HR files still needed, and that the personal-details, qualification and sensitive-data slices are the next plans.

---

## Self-review (2026-11-21)

- **Spec coverage:** keep legacy Emp ID / Emp No → Task 6; rebuild chains with an exceptions list → Tasks 4–5; rehire groups confirmed by HR → Tasks 5–6; category mapping → Task 4; sequences above the maximum → Task 6; reconcile and rehearse → Tasks 7–8; staging and rollback (migration standard §6) → runbook. Out of scope and named: personal details, qualifications, experience, sensitive data (salary, bank, IDs), leave/attendance/payroll/shift data, user accounts.
- **Type consistency:** `Plan` / `Term` (Task 4) are what Tasks 5 and 6 read and write; `structure-map.csv` (Task 2) is consumed in Tasks 5–6; `legacy_employee_numbers` (Task 3) is written in Task 6 and checked in Task 7.
- **Defaults taken that you can change:** probation categories become Contract when the person has a contract record (otherwise Permanent); an earlier term of a person who is now Contract/Permanent is Trainee only when it is the first and ≤ 12 months, otherwise Contract; overlaps of ≤ 31 days are trimmed automatically; consultants are not imported; the existing test employee is deleted before the first apply.
