# Design — HRM registration masters and Emp ID / Emp No numbering

Status: **draft for approval** · 2026-11-21 · Nothing is built until this is approved. Running notes and evidence: [`Memory.md`](./Memory.md).
Approach chosen by the product owner on 2026-11-21: **A — masters first, in two waves**.

## Intent and why

The old HRM (InteliQo, running now) is being replaced by an HRM inside CHAMS. InteliQo is the **reference only**: tables, masters,
triggers and views are redesigned to current production standards (server-side authorization, audit, effective dating, append-only
history), and the data is migrated, not copied table-for-table. CHAMS already has a person / employee / user model; a user account is a
login that may be linked to an employee, never the same thing (CLAUDE.md rule 1).

First deliverable: **everything needed to register an employee**, starting with the master screens, clean data, and the rule that issues
employee identifiers. The HR Policy — TMC **Draft 2 is final** and is the source of the categories and rules
(`design_templates/hr_Policy/HR Policy - TMC  Draft 2.pdf`).

## Goals

1. **Wave 1 — plain lookup masters** with standard CHAMS master screens (`master-crud-pattern`), clean data, and an import with a
   spelling/duplicate review the owner signs off before anything is written.
2. **Wave 2 — policy-driven masters and numbering:** stage, employment category, master settings (incl. the re-engagement gap),
   the employment record, and **automatic** Emp ID / Emp No issue.
3. A migration **plan** (dry-run + exceptions list) for the Emp ID / Emp No chains in `medi_hrm`; the actual employee import is a later slice.
4. Every master is permissioned, scoped, audited and works in light/dark and at mobile width.

## Non-goals / anti-goals

- Not in this work: the registration form itself, personal/qualification/experience/statutory data, leave, attendance, payroll,
  appraisal, separation, training, recruitment. (Later slices; policy pp. 29–53 are not yet analysed.)
- No table-for-table copy of InteliQo. No InteliQo stored procedures or triggers carried over as-is.
- No writes to InteliQo or its MySQL, ever; every read is `SELECT`/`SHOW` (it is production).
- No silent guessing: ambiguous number chains and suspected rehires go to an exceptions list for HR to confirm.
- Failure even if it "works": two people sharing an Emp No, a number reused, a history row overwritten, a master imported with
  PERMENENT/CONFORMATION-style spellings or duplicates, or renewal creating a number with no approval.

## Constraints

- All CHAMS rules in `CLAUDE.md` apply: layering (action → service → repository), `withTransaction()`, audit in the same transaction,
  `DECIMAL` money, UTC `DATETIME(3)`, append-only history, document numbers from `document_sequences` with `SELECT … FOR UPDATE`.
- **Approval needed before:** any schema change (Wave 2 especially), new npm dependency, anything touching auth/authorization.
- The user commits manually. Tests are written, **not run** until approved. Migration numbers continue from `0041`.
- Source database: `medi_hrm` on the local MySQL (4,899 employees). Other copies (`newhr`, `hr_*`, `kmc*`) are not used.
- The approval engine (M3) is deferred: renewal/conversion approval needs an interim mechanism or waits for M3 (open question 1).

## Decisions already made by the product owner (2026-11-21)

1. HR Policy Draft 2 is final; its categories replace InteliQo's 12.
2. **Emp ID** = one per employment relationship, unique across the campus. **Emp No** = one per term; **each Emp No has its own file**.
3. Probation gets **no** separate Emp No; it is a period (6 months, extension ≤ 60 days, total ≤ 240 days) on the term.
4. **New Emp No** at: Contract renewal, Contract → Permanent, Trainee/NATS → Contract, and every 6-month Post-retirement contract term.
5. **Same Emp ID** when a Trainee/NATS is re-engaged as Contract, if the gap is within a **master setting (default 30 days)**.
6. A **rehire gets a new Emp ID**; a **retiree** re-engaged on a post-retirement contract gets a new Emp ID, then a new Emp No every 6 months (max 3 years).
7. Emp No is typed by HR today with no prefix; the new system **issues it automatically**.
8. Trainee/NATS time does not count toward the 1-year contract requirement for Permanent.

## Approaches considered

- **A. Masters first, two waves — chosen.** Plain lookups first (low risk, visible, clean data), then the policy-driven masters, the schema
  change and numbering in an isolated, separately reviewed wave. Registration builds on both.
- B. One thin end-to-end slice (register one person fully). Proves the design fast but forces the schema decision before the master data is
  reviewed and leaves screens half finished.
- C. Migration engine first. Attacks the hardest risk (308+ people with several numbers) early but shows nothing in the UI and the target
  schema is not yet fixed.

## Design

### Model (Wave 2; needs approval as a schema change)

```
persons                    the human, one row for life (existing). A rehire keeps the same person row.
 └─ employments            NEW — one per Emp ID: person_id, emp_id, started_on, ended_on, end_reason
     └─ employees          existing, one row per Emp No (a term): + employment_id, stage, category, previous_employee_id,
                           term_start/term_end, probation dates, status gains CLOSED (+ closed reason)
```

- `employees.status`: today `ACTIVE`/`LEFT` with `CHECK ((status='LEFT') = (left_on IS NOT NULL))`. A closed term is not a person leaving,
  so add `CLOSED` with a reason (`RENEWED`, `CONVERTED`, `COMPLETED`) and adjust the check. `LEFT` ends the employment.
- **Stage** (fixed list, not a master): Apprentice-NATS, Trainee, Contract, Permanent, Post-retirement contract.
- **Employment category** (editable master): holds contract/probation periods, statutory flags (PF/ESI/LWF), leave entitlements
  (leave rules themselves are a later slice) and maps to a stage. Replaces `hrm_emp_category`, `employee_type`, `employee_status`.
- **Staff group** (editable master): clinical, non-clinical, teaching, directors, … (from `institution_type`).
- **Probation** is columns on the term (start, mid-review due/done, final review due/done, extension days, confirmed_on), not a stage.
  Validation: extension ≤ 60 days and total ≤ 240 days.
- Departments already support a hierarchy (`parent_department_id`), so InteliQo **department sections** become child departments;
  designations are per organization (existing). InteliQo **branches** map to CHAMS organizations, not a new master.

### Numbering (Wave 2)

- `document_sequences` provides two series: **Emp ID** and **Emp No**. Issued inside the same transaction that creates the row,
  with `SELECT … FOR UPDATE`. Never reused, so gaps are allowed. Emp No is one running numeric series, no prefix (matches today's numbers).
- Initial values start above the highest legacy value after the data check (text, duplicates, out-of-range numbers in `hrm_emp_master`).
- No manual typing. An override, if wanted, is a separate audited permission (open question 4).
- **Number change** = one transaction: close the old term (`CLOSED` + reason + `term_end`), open the new term with `previous_employee_id`,
  issue the number, write the audit event. Nothing is overwritten.
- **Same-Emp-ID rule:** a Contract engagement may join the earlier Trainee/NATS employment only if the gap is ≤ the master setting
  (`app_settings`, default 30 days, editable by Super Admin/Admin); otherwise a new employment and Emp ID are opened. Rehire and
  post-retirement always open a new employment.
- **Renewal/conversion is proposed, never automatic** (policy: no automatic extension; Contract→Permanent needs a re-interview and
  management approval). The system lists terms ending within 60 days; the new term is created only after approval.

### Wave 1 masters (CHAMS-style, each with Access/View/Add/Edit permissions, audit, deactivate-never-delete)

Salutation · blood group · religion · nationality · state · district · locality/PIN (InteliQo "region") · education level · qualification ·
course · specialization · board · university · registration council · bank · grade · doctor type · staff group.
Gender stays the existing enumeration on users/persons. Departments, designations, organizations, campuses already exist and are **reused,
not re-imported** (InteliQo departments/designations/sections are matched to them and any gaps proposed).

Rules for the data: proper case, trimmed, no duplicates (case/spacing/punctuation-insensitive), standard names where a public standard exists
(states/districts, councils, universities, boards), and only rows referenced by an employee imported by default; unused rows are listed for
the owner to keep or drop.

### Import and review

1. Read-only extraction from `medi_hrm` into a scratch/staging area (not the live CHAMS tables).
2. Cleaning report per master: spelling, duplicates, near-duplicates, unused, proposed canonical value. Known errors found:
   PERMENENT, CONFORMATION, CONSULTAION, HOUSESURGENCY, "TRAVANCORE COCHIN COUNCIL"; duplicates in specialization (141 groups), board (28),
   course (12), specialized (7), region near-duplicates and 3,387 padded values.
3. Owner approves the cleaned list per master. Only then does the import run (idempotent, keyed by a legacy id column kept for traceability).
4. Reconciliation report: counts in = counts out, rejected rows with reasons.

### Migration plan for numbers (analysis only in this work)

- Rebuild each person's chain from `hrm_emp_contract_detl`, `hrm_emplog_contract`, and the first/last date each number appears in
  `punch_master`, `hrm_duty_plan`, `hrm_emp_wage_log`, `hrm_halfdayrequest`, `doctor_dutyplan`.
- Measured: 4,899 people; 308 with 2–5 numbers in contract detail, 108 more in the log; 575+ people with old-number punch rows
  (240,205 rows) and 645 in duty plans (246,078 rows); 579 people whose current number is missing from the contract table;
  `hrm_emp_contract_log` is empty. Disagreements and gaps → exceptions list for HR.
- Suspected rehires (same name + date of birth + mobile under different `em_id`) are linked to one `persons` row with several Emp IDs, for HR confirmation.
- InteliQo category mapping (to be confirmed): Permanent/PERMENENT DOC → Permanent; Fixed Term 1/2, Internal Contract → Contract;
  Primary/Secondary Probation and Probation → probation period on the term; Apprenticeship → Apprentice-NATS;
  Training, External Trainee → Trainee; Consultaion → out of HRM scope.

## Wave plan and deliverables

| Wave | Deliverable | Needs approval first |
| --- | --- | --- |
| 1 | Migrations for the lookup masters (+ permissions); master screens, services, repositories, validations; cleaning reports; import tool with dry-run; unit/integration/e2e tests written | schema (migration list), any new npm package |
| 2 | Migration for `employments`, employee columns, `CLOSED` status, stage/category/staff-group masters, settings; numbering service; renewal proposal list; chain-rebuild dry-run report | schema, authorization changes |
| later | Registration form; employee import; leave/attendance/payroll/separation | their own designs |

## What is left to the builder

Table and column names (per `naming-standard.md`), exact permission codes, screen layout following `master-crud-pattern`,
validation messages, the cleaning heuristics, and the test plan.

## Calls made by the designer after the builder check (owner: please check these)

1. **Number series:** Emp ID and Emp No are two separate series, per campus only (one campus today); no per-organization series.
   Legacy Emp IDs keep InteliQo's `em_id` values.
2. **Seeding legacy numbers:** the migration tool writes legacy Emp IDs/Emp Nos directly through a privileged seeding path (not an HR
   override), then sets each series above the highest value. The numbering service issues new numbers only after the seed. This keeps
   "no manual typing" for HR while still letting the import preserve old numbers.
3. **`employees.employee_no`** (existing, `VARCHAR(30)`) becomes the Emp No column; its `EMP0001`-style values and the HR "edit number"
   ability are replaced by the issue rules above (the edit right is removed — an authorization change, called out for approval).
4. **Masters are campus-wide lookups** (banks, states, qualifications, …); designations stay per organization (existing).
5. **Sign-off of cleaned lists** is a CSV/report per master reviewed by the owner outside the app; no in-app review screen is built.
6. **Staff group** is kept as a master (renamed from `institution_type`).
7. **Gap rule:** counted in calendar days from the earlier term's `term_end` to the new term's start; the earlier term stays `CLOSED`
   with reason `COMPLETED`; the earlier employment gets `ended_on` and an end reason when the gap is exceeded.
8. **InteliQo mapping edge cases:** probation categories become a period on the term whose stage is Contract if the person has a contract
   record in `hrm_emp_contract_detl`, otherwise Permanent — both flagged for HR on the exceptions list; "PERMENENT DOC" → Permanent;
   "CONSULTAION" and consultants are left out of the import and listed.

## Open questions (need the owner)

Answered by the owner on 2026-11-21 after the builder check:
- **Transfers between the eight organizations keep the same Emp ID** (and, since numbers change only at stage/renewal events, the same Emp No).
  A transfer is an effective-dated change of organization/department/designation inside the same term, not a new term or employment.
  Consequence for the schema: `organization_id` is current-state data on the assignment history, not part of the employment's identity;
  the Emp ID/Emp No uniqueness keys are campus-wide. (Designer's reading of "same Emp ID" — owner to confirm the Emp No part.)
- **Interim approval:** a simple **"Approve and issue next term"** action, behind its own permission, audited, built so the approval engine (M3)
  can replace it later. No multi-step chain now.
- **Existing `employees`/`persons` rows are test data.** They may be replaced by the new numbering; the HR "edit number" right is removed
  (an authorization change — approval of this design covers it).

Still open for later (not blocking):

1. Renewal/conversion approval: HOD → Head HR → management — build an interim approval now, or wait for the approval engine (M3)?
2. Import scope: only masters referenced by employees (my default), or everything cleaned? Who signs off the cleaned lists?
3. Is a **staff group** master wanted, or is `institution_type` kept as is?
4. Is a manual Emp No override needed at all (audited permission), e.g. for legacy numbers during migration?
5. Official spellings: council names, "Confirmation", "Consultation", "House Surgeon/Housemanship".
6. Should InteliQo's mixed-case-less (ALL CAPS) data be stored in proper case everywhere, including names of departments?
