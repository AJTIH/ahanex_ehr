# Memory — Rebuilding InteliQo HRM inside CHAMS (Ahanex)

Session notes for continuing later. Written 2026-11-21. **Status: discussion / recon only. No design doc written or approved, nothing built, no CHAMS or InteliQo data changed.**
Process in force: brainstorming → approaches → written design doc → approval → plan (`superpowers:writing-plans`). CLAUDE.md gates apply (approval before schema change, new dependency, auth changes). Tests are written but not run until approved.

## 1. Goal (user's words, condensed)
- Build the new HRMS in CHAMS. The old InteliQo is the **reference only**.
- Migrate the data, but **not table-for-table**: redesign tables, masters, triggers, views, with proper security and current production standards.
- **First slice: all master screens needed for employee registration.** The employee master and user master already exist in CHAMS; a user is a login account linked to an employee only if that person needs login (CLAUDE.md rule 1).

User's three steps:
1. Identify the masters needed for employee registration (from InteliQo, plus anything else needed).
2. List the masters and their tables and data from MySQL; **check spelling and industry standards before import**.
3. Implement the Emp ID / Emp No logic (below).

## 2. The old system (InteliQo) in short
- **Frontend** `D:\0-InteliQo_Live_Build_Copy\inteliqo_V1`: React 17, CRA 4, CoreUI + MUI + ag-grid mix, Redux, ~1,300 files, ~316 routes. Modules: masters, employee records, attendance/duty plan/punch, leave/OT/manual punch with Incharge→HOD→HR→CEO approvals, payroll, doctors payroll, appraisal, resignation/due clearance/full-and-final, training (largest), reports. Recruitment nearly empty.
- **Backend** `D:\0-InteliQo_Live_Build_Copy\InteliqoApi`: Express 4, callback `mysql`, ~143 API folders, JWT, bcrypt, ZKTeco biometric DB read, binlog trigger on `punch_data` computing punch in/out, node-cron jobs, files on local `D:/DocMeliora/Inteliqo`.
- **Main security problems found (reported earlier, not re-verified by hand):** JWT secret hardcoded and equal to the live key; no role checks on the server; ~119 routes without auth; public log endpoints; path traversal in file serving; some SQL string interpolation (TrainingDashboard, DoctorsProcess); plain HTTP; no login rate limit; default password = employee number; personal documents committed in git.

## 3. Source database
- Server: the MySQL 8.0.41 on this machine (localhost:3306). Credentials are in `InteliqoApi\.env` — never copy them into docs.
- **Use `medi_hrm`** as the source: 190 tables, 4,899 employees, latest joining 2026-11-19, restored 2026-11-20. (It was missing on the first attempt, then appeared.)
- Other copies exist and are **not** to be used: `newhr` (4,831 employees), `hr_06_09_2026`, `kmc_hr_28_03_2026` (looks like a separate organisation). Do not touch other databases on that server (`chams`, `kmc*`, etc.).
- Everything run so far was read-only (`SELECT`, `SHOW`, `information_schema`). Keep it that way; the source is production.
- Objects: 1 view, 17 procedures, 9 triggers in `medi_hrm` (not yet read).
- Helper scripts and `masters.json` (lookup data only, no personal data) are in the session scratchpad (`...\scratchpad\`); the scratchpad may be cleared, so re-run if missing.

## 4. Emp ID / Emp No rule (the main business logic)
- **Emp ID** = one per human, unique across the whole campus, **never changes until retirement**. Used for total experience, contract renewal history, etc.
- **Emp No** changes: one number during training, another for probation, another for each contract term (a **new number at every contract renewal**), another on conversion to permanent (from contract or directly).
- **Each Emp No has its own separate file** (its own leave, attendance, payroll, documents).
- **HR types the Emp No manually today, no prefix. The new system must generate it automatically.**

### Agreed model for CHAMS (proposal, user has confirmed the rule, not yet the schema)
| Concept | CHAMS |
| --- | --- |
| Emp ID | `persons` gets a campus-unique `emp_id` issued from `document_sequences` |
| Emp No | one `employees` row per number, each with its own file |
| Experience / contract history | roll up by `person_id` across all that person's numbers |

- Number change = close the old `employees` row, open a new one, **in one DB transaction**, with an audit record and a reason (converted / renewed). Nothing overwritten.
- `employees` needs a **stage** (training / probation / contract / permanent) and a link to the previous number.
- Existing `employees.status` is only `ACTIVE`/`LEFT` with a check tying `LEFT` to `left_on`. A closed number is not a person leaving, so a third ending (e.g. `CLOSED`) with a reason is needed. **This is a schema change and needs user approval.**
- Number generation proposal: **one running numeric series for all stages, no prefix, issued from `document_sequences` with `SELECT … FOR UPDATE`, never reused (gaps allowed), starting above the highest legacy number** (after checking the data for text, duplicates, odd values). Manual typing removed; any override only via a separate audited permission, if wanted.
- Renewals: system proposes the renewal as the term end approaches; HR (later the approval workflow, M3) confirms. Fully silent automatic creation was flagged as risky; the user has not yet said which they want.

## 5. What the data shows about numbers (medi_hrm)
- `hrm_emp_master`: 4,899 rows, `em_id` unique and `em_no` unique per row, so **one row per person and `em_no` is overwritten in place** on each change. Active ≈ 1,700. `em_no` range 1–17671, `em_id` range 1–5768.
- Old numbers survive only in:
  - `hrm_emp_contract_detl` (2,518 rows): 2,173 people, **308 with 2–5 numbers**.
  - `hrm_emplog_contract` (924 rows): 783 people, 108 with 2–4 numbers.
  - `hrm_emp_contract_log` (old/new number table): **empty**.
  - rows of other tables written under the old number.
- Tables carrying both `em_id` and `em_no` (~29): e.g. `punch_master` (575 people, 240,205 rows under an old number), `hrm_duty_plan` (645 people, 246,078 rows), `hrm_emp_wage_log` (536 people, 1,838 rows), `hrm_halfdayrequest` (116 people, 577 rows), `doctor_dutyplan`, `doctor_punch_master`, `training_master`, `night_off_request`. `hrm_ot_master` is empty.
- 579 people whose current number is missing from the contract table: chain is incomplete for them.
- **Migration plan for numbers:** rebuild each person's chain from (a) contract terms, (b) log snapshots, (c) first/last date each number appears in punch and duty data. Disagreements go to an **exceptions list for HR to confirm**; no silent guessing. Then attach each old attendance/duty/wage row to the right `employees` row by date.

## 6. Masters needed for registration (from the InteliQo form)
Form fields use: salutation, gender, branch, institution type, department, dept-section, designation, doctor type (+ clinical type), employee category, grade, region (permanent and present), religion, blood group; also education side (qualification, course, specialization, board, university, registration type), bank, state, district, nation.

Row counts in `medi_hrm`: branch 5 · institution_type 10 · department 110 · dept_section 250 · designation 404 · doctor_type 2 · emp_category 12 · grade 2 · region 4,912 · religion 4 · bloodgroup 9 · salutation 6 · employee_type 7 · employee_status 3 · nation 1 · state 31 · district 21 · bank_master 47 · hrm_bank 2 · qualification 8 · course 197 · education 8 · specialization 756 · specialized 376 · board 61 · university 19 · registration type 7 · leave type 12 · shift 106.

### Quality findings (spelling / duplicates)
- Spelling: **PERMENENT** (employee type and category "PERMENENT DOC"), **CONFORMATION** (→ Confirmation), **CONSULTAION** (→ Consultation), **HOUSESURGENCY**, "TRAVANCORE COCHIN COUNCIL" (check official name), "MASTER OF COMPUTER APPLICATION".
- Duplicates: `hrm_mast_specializtion` 141 duplicate groups (e.g. AGRICULTURE ×7, one per course); `hrm_specialized` 7 (BIOPHYSICS / BIO-PHYSICS …); `hrm_board` 28 (each state twice); `hrm_mast_course` 12 (BA / B.A, "MHA "); `hrm_dept_section` 14 repeated names across departments (acceptable); no same-department duplicate sections.
- `hrm_region` (4,912 villages/localities/pincodes): 3,387 trailing-space values, a few near-duplicates (EDANAD, KANNANKARA / KANNAN KARA, GOVINDA PURAM / GOVINDAPURAM …); only 1,235 used by employees.
- Everything stored in capitals; plan: store proper case.
- Unused: 15/110 departments, 151/404 designations, 67/250 sections never referenced by an employee; inactive flags: 17 departments, 5 designations, 71 sections. Plan: import only referenced rows and give the user the rest as a list to decide.
- 1 employee has no designation.
- Branches TMCH, TNC, TMC, TSSH, TDCH correspond to CHAMS **organizations** (campus → organization → department); map them, do not import them.
- CHAMS already has masters for department, designation, organization, campus, building/floor/room, doc categories etc.; reuse, don't duplicate.

### Categories (InteliQo `hrm_emp_category`, with employees using each / active)
PERMANENT 2261/1011 · FIXED TERM 1 (365 d, grace 5) 687/354 · INTERNAL CONTRACT (365) 103/29 · PRIMARY PROBATION (180) 235/0 · APPRENTICESHIP (365) 310/76 · TRAINING 2/0 · FIXED TERM 2 (365, grace 5, inactive) 50/0 · SECONDARY PROBATION (180, inactive) 5/0 · PROBATION (180) 474/164 · EXTERNAL TRAINEE 142/32 · CONSULTAION 0/0 · PERMENENT DOC 630/461.
The category also carries leave entitlements (CL, SL, EL, NH/FH, week-off/day-off, ESI/PF/LWF flags, maternity, conference, LOP).

## 7. Proposed split of overlapping concepts (awaiting user's answer)
InteliQo has four overlapping lists: `employee_status` (probation/training/confirmation), `employee_type` (permanent/contract/part-time/internship…), `hrm_emp_category` (stage + rules), `institution_type` (clinical/non-clinical/teaching/directors).
Proposed in CHAMS:
1. **Stage** — fixed list (training, probation, contract, permanent); not an editable master; each Emp No belongs to exactly one stage.
2. **Employment category** — editable master with contract/probation periods, grace, leave entitlements, statutory flags.
3. **Staff group** — clinical / non-clinical / teaching / directors etc.

Next-number trigger proposal: term end = start + the category's period; a week or two before it the person appears on a "due for renewal/conversion" list; HR chooses renew / convert / end; the system closes the old number and issues the next in one transaction, starting the day after the old one ends.

## 8. Open questions (ask user next)
1. Agree with the three-way split (stage / category / staff group)?
2. Should the category's contract/probation period decide when the next number is due (HR confirms), or does HR decide every time?
3. Is the 5-day grace part of the due date, or only a paperwork window?
4. Renewals: system proposes + HR confirms (my recommendation) or fully automatic?
5. Is a manual override of the auto-generated Emp No needed at all (audited permission)?
6. Which masters to import: only those referenced by employees, or everything cleaned? Who approves the cleaned list?
7. Do any InteliQo masters outside registration (leave types, shifts, bank) belong in this first slice, or later?
8. Confirm the official spellings (council names, Confirmation, Consultation, House Surgeon / Housemanship).

## 9. Next steps
1. Get answers to §8; then lay out 2–3 build approaches in their own message and have the user pick one.
2. Write the design doc (`docs/superpowers/specs/…` or `doc/plan/` per project convention), run the builder check, get approval.
3. Then the plan (`writing-plans`). Likely contents: migration for new masters/columns (needs approval first), master screens per `master-crud-pattern`, auto Emp No service, import tooling with a dry-run + exceptions report, tests written but not run.
4. Still to inspect read-only: the 17 procedures, 9 triggers and the view in `medi_hrm` (attendance logic lives there), the remaining history tables, and sample data for the exception count.
5. Record assumptions in `doc/plan/open-questions.md` and update `Version.MD` when something user-visible ships.

## 10. New HR Policy — TMC, Draft 2 (read 2026-11-21)
File: `design_templates/hr_Policy/HR Policy - TMC  Draft 2.pdf` (53 pages). It is a **draft**, so treat it as input, not an approved rule (CLAUDE.md: don't turn an open point into a rule). Text extracted to the scratchpad `policy.txt` (needs Node 20+; pdfjs-dist in the project works now that Node is v24).
**Read so far:** employee categories, transitions, rehire, onboarding/appointment order/employee file, probation, contract completion, start of leave. **Not yet read in detail:** leave entitlements, attendance, payroll, separation, due clearance, full and final (pp. 29–53).

### Categories in the policy (replace InteliQo's 12 categories)
| Category | Rules |
| --- | --- |
| **Apprentice – NATS** | not an employee; stipend, no PF/ESI; relieved at end; no right to employment; staff nurses no longer eligible |
| **Trainee** | fixed **one year, no extension**; stipend; relieved at end (KMC trainees currently covered by ESI/PF) |
| **Contract** | **one-year term**; from completed NATS/trainee (only if minimum-wage criteria met), or new joiners with <2 years experience and gross > INR 15,000 / minimum wage; PF/ESI by threshold |
| **Permanent** | after 1 year as contract with satisfactory performance (trainee/NATS time does not count), or new joiners with >2 years relevant experience and gross > INR 15,000 |
| **Post-retirement contract** | retired at 56; **6-month contracts, renewable up to 3 years total**; PF account closed first; gross > INR 21,000; afterwards consultancy only (not an employee) |

### Transitions and rehire
- **No direct move from NATS/Trainee to any category.** They are relieved under the Separation policy, must re-apply, go through full recruitment, and only those who completed the full year are considered, **only for Contract**.
- **Contract → Permanent is not automatic**; needs performance review + **re-interview** + management approval; the category changes only on formal approval.
- **Contract completion timeline:** HR starts the review **60 days before** end; HOD review ≥40 days before; HOD recommendation ≥30 days; HR note to management ≥20 days; HR escalates if no decision **10 days** before end. **No automatic extension**: without written approval the contract ends on the end date.
- **Rehire:** needs management approval first; rehired employees are **treated as new hires** (seniority, leave accruals, benefit continuity do not carry forward automatically). A blacklist is kept by HR.
- Unauthorised absence > 8 consecutive days = break in service.
- External hires aged 18–45; retirement at 56; positions filled within 45 days of requisition approval.

### Probation
- **6 months from joining for all new employees**; mid review day 85–95 (outcome to HR by day 100); final review day 145–155 (outcome to HR by day 160); confirmation letter by day 180; **extension ≤ 60 days, total capped at 240 days**. HR sends a monthly intimation to HODs on the 1st.
- Staff **absorbed to permanent after a fixed-term contract get no further probation** if the HOD and HR find them satisfactory.
- Background verification must finish before probation ends.

### Other points that touch the design
- Appointment order / contract issued within 3 days of joining, signed in duplicate.
- Employee file: pre-employment, employment, asset and separation document groups; electronic files access-restricted; kept **3 years after separation**, then archived. Fits the CHAMS file/document engine and "each Emp No has its own file".
- A **manpower structure** (positions, job responsibilities, pay scales per department) is kept in the HRMS, version-controlled and date-stamped; changes go HOD → Head HR (3 days) → Management (3 days). Needs a versioned master and the approval engine (M3).
- Leave policy covers permanent, contract, post-retirement contract, trainees and NATS apprentices; HOD approval within 3 days; max 5 consecutive days; >4 days needs directors' approval.

### What this changes in the earlier discussion
1. **Stage list differs.** The policy has Apprentice-NATS, Trainee, Contract, Permanent, Post-retirement contract. "Probation" is a 6-month period *inside* new employment (not a separate category), and is skipped for contract → permanent. The earlier four-stage list (training / probation / contract / permanent) must be reconciled with this.
2. **No automatic renewal.** The policy forbids automatic extension, so the system must only *propose* (60 days before end) and a **workflow with HOD, Head HR and management approval** creates the next Emp No. Recommendation: renewal/conversion needs the approval engine (M3, still deferred) or an interim simple approval.
3. **Training and NATS end with exit, not a conversion.** The next engagement is a *new hire* (re-apply) for the same person. Needs a rule: same Emp ID, new Emp No, a gap allowed, relieved record in between. Experience roll-up must not count trainee/NATS time toward the one-year contract requirement.
4. **Rehire resets seniority**, but the user said Emp ID is for the whole time until retirement and gives total experience. Needs a decision: rehired person keeps the same Emp ID (with a break marker) but seniority/leave restart.
5. Contract periods are one year (not 365/5-day grace as in InteliQo). The policy mentions no grace period.
6. InteliQo "Fixed Term 1/2" and "Internal Contract" have no equivalent in the policy; "Primary/Secondary Probation" likely map to the single probation period (with extension).

### New questions for the user
- Does **probation still get its own Emp No**, now that the policy treats it as a period inside employment? Or is it a flag on the same number until confirmation (and a new number only at Contract→Permanent, Trainee/NATS→Contract, each renewal)?
- Is Draft 2 already in force at TMC, or still under review? Do the old InteliQo categories keep running for existing staff during migration?
- Is the **Post-retirement contract** a new Emp No each 6 months?
- Rehire: same Emp ID with a break, or a new Emp ID? How should experience be shown?
- Who approves renewal/conversion in CHAMS (HOD → Head HR → management) and is the interim approval acceptable before M3 exists?

## 11. Decisions by the user (2026-11-21) — these override earlier drafts of §4 and §7
1. **HR Policy Draft 2 is final** and in force. Model the policy's categories, not InteliQo's 12.
2. **Probation gets no separate Emp No.** It is a period (6 months, extendable to a 240-day cap) on the same number; reviews are dates/events on the term.
3. **A rehire gets a new Emp ID** (and therefore a new Emp No). Experience does not roll across a rehire, consistent with the policy ("treated as new hires").

### Design consequences (proposal, not yet approved)
- **Emp ID is per employment relationship, not per human.** Three levels:
  - `persons` — the human, one row for life (CLAUDE.md rule 1; a rehire keeps the same person record, no duplicate profile).
  - **employment** — one per Emp ID, from joining until separation/retirement (new table, e.g. `employments`: person_id, emp_id, started_on, ended_on, end reason). A rehire opens a new employment with a new Emp ID.
  - `employees` — one row per Emp No (a term inside an employment), each with its own file, linked to the previous term.
  This replaces the earlier idea of putting `emp_id` on `persons`. Needs user approval (schema change).
- Number changes inside one employment: Contract renewal → new Emp No; Contract → Permanent → new Emp No; Post-retirement contract → new Emp No every 6 months (assumption, not confirmed). **Probation → confirmation: no number change.**
- Stages in the new model: Apprentice-NATS, Trainee, Contract, Permanent, Post-retirement contract. Probation = dates + status on the term (start, mid-review, final review, extension days ≤ 60, confirmed_on), not a stage.
- Emp No stays one running numeric series, system-issued, never reused. Emp ID is a second series from `document_sequences`.
- Experience and contract renewal count roll up by Emp ID (one employment) only.
- Migration: InteliQo `em_id` → CHAMS Emp ID (kept as is for continuity). Find possible rehires in `medi_hrm` (same person under different `em_id`: match name + date of birth + mobile) and link them to one `persons` row with several Emp IDs; list for HR to confirm. Old `em_no` chains rebuilt per §5.
- Old InteliQo categories map to the policy: PERMANENT / PERMENENT DOC → Permanent; FIXED TERM 1, INTERNAL CONTRACT → Contract; PROBATION, PRIMARY PROBATION, SECONDARY PROBATION → period on the term; APPRENTICESHIP → Apprentice-NATS; TRAINING, EXTERNAL TRAINEE → Trainee; CONSULTAION → consultancy (not an employee, out of HRM scope); FIXED TERM 2 → Contract (inactive). To be confirmed.

### Design doc written 2026-11-21
`doc/plan/design-hrm-masters-and-numbering.md` (approach A, two waves). Builder check done; owner answered: transfers between organizations keep the same Emp ID; interim renewal approval = simple "Approve and issue next term" action (own permission, audited, M3 replaces later); existing employees/persons rows are test data (may be replaced, HR edit-number right removed). Designer's calls are listed in that doc for owner review. **Next: owner approves the design doc, then `writing-plans`.**

### Design approved and Wave 1 plan written (2026-11-21)
Owner **approved** `design-hrm-masters-and-numbering.md` (including the Wave 2 schema change, removal of the HR edit-number right, and the designer's calls). Wave 1 plan: `doc/plan/plan-hrm-wave1-lookup-masters.md` (7 tasks: cleaning library, read-only extractor + review CSVs, migration `0042` for 18 lookup tables, config-driven `hr-master` feature copied from `doc-master`, screens/routes/nav, load tool with dry-run, close-out). **Waiting for the owner to review the plan and pick an execution method** (subagent-driven or native). Nothing is built yet. Gates during execution: show migration 0042 and get approval before `db:migrate`; run `load --dry-run` and review before `--apply`; tests are written, not run, until the owner approves. Wave 2 gets its own plan after Wave 1.

### Wave 1 BUILT (2026-11-21) — execution notes
Executed natively (all 7 plan tasks): `src/features/hr-master/**` (config-driven, 18 masters, copied from doc-master), migration `0042_create_hr_lookup_masters.sql` (**written, NOT applied — owner must approve then `npm run db:migrate` + `npm run db:seed`**), nav groups (Settings → HRM · Personal/Education/Employment; moved from the HRM module 2026-11-21, URLs now `/settings/hrm/masters/<key>`), 72 permissions added to `src/constants/permission-catalogue.js`, routes `/hr/masters/[kind]`, tests written (unit, component, integration, e2e — **none run**), import tools `scripts/hr-import/extract.mjs` and `load.mjs`, docs (Version.MD, phase plan, open-questions, master-crud-pattern skill).
- **extract.mjs already run once, read-only, against `medi_hrm`** (credentials passed from the old API's `.env` in memory only). Review CSVs are in `database/ops/hr-import/` (`summary.csv` + one `<key>.review.csv` per master). Owner action: review/edit `action` and `proposed`, then `load.mjs --dry-run`, then `--apply`. Re-run extract any time (it overwrites the CSVs, so do it BEFORE editing them).
- Summary at extraction: localities 4,912 rows (1,252 keep, 3,659 review/unused); courses 197 (156 keep, 7 merge, 34 review); specializations 756 from `hrm_mast_specializtion` (246 keep, 356 merge, 154 review; the other list `hrm_specialized` misses 157 referenced ids); boards 61 (14 keep, 29 merge, 18 review); banks 47 (only 2 used); qualifications 8 (no employee reference; all review); states 31 (6 kept because kept localities need them), districts 21 (20 kept).
- Rulings made during execution: (1) `csv.js` was created in Task 2 (not 6) because the extractor needs it; (2) added `cascadeParents` so a kept child keeps its parent (states/districts would otherwise be orphaned); (3) added `--dir` to `load.mjs` so the integration test never touches the owner's CSVs; (4) acronym rule: all-caps words with no vowel stay upper-case (MVSC), abbreviation list applies only to all-caps words (so "Ms" stays "Ms"); (5) an invalid PIN code is loaded as empty with a warning (the row is not lost); (6) `permission-catalogue.js` now imports the pure-data `hr-masters.js` (needed so the seed and the role editor list the 72 rights).
- **Build status:** `npm run lint` clean. Default `npm run build` (Turbopack) fails here on `next/font/google` (Nunito Sans) module resolution — not from this change (Google Fonts is reachable). `NODE_ENV=production npx next build --webpack` passes and lists the three `/hr/masters` routes (now `/settings/hrm/masters`). The shell has `NODE_ENV=development` set globally (Next warns).
- `next.config.mjs` shows an uncommitted `allowedDevOrigins` line that is not from this work.
- **Final review done (fresh reviewer, no Critical findings).** Fixed in one pass (tests written, not run): duplicate names now compared ignoring case, inner spaces, punctuation and Latin accents (`findByName` + `dedupeKey`; schema collapses spaces); `dedupeKey` keeps Malayalam vowel signs; extractor refuses to overwrite existing review CSVs without `--force`; loader never overwrites a row edited in the app (`updated_by` set) or blanks a PIN from an empty cell; a duplicate-key error on one row becomes a reject, not a failed run; counts must balance before commit; test expectations corrected (schema trailing-space case, table "Inactive", "Permanent Doc").
- **Deferred minors:** (1) create page gated on ADD but `parentOptions` needs VIEW (500 for ADD-without-VIEW); (2) parent-active and active-children checks run outside the transaction (race); (3) `sql-guard` weaker than it claims for `'--'` inside strings (not exploitable today); (4) "use the search box" notice only searches loaded rows; (5) load audit event is `IMPORT`/no actor (plan said `HR_MASTER_IMPORTED`), written even if nothing changed, and the report does not name the survivor of a duplicate; (6) audit naming differs from plan text (matches doc-master; update the plan text); (7) e2e VIEWER test asserts a hidden link on a page that is already 403; (8) decide whether `database/ops/hr-import/*.csv` is committed.

### Wave 2 plan written (2026-11-21)
`doc/plan/plan-hrm-wave2-employment-and-numbering.md` (10 tasks): migration 0043 (employment categories, policy settings defaults, rights) → category master → HR policy settings → migration 0044 (employments, term columns, `CLOSED` status, numeric Emp No, probations, org on assignments) → pure `termRules` + `employmentService` → employee feature changes (create/transfer/leave, no manual Emp No) → renewals list + "Approve and issue next term" → probation → read-only chain/rehire report on `medi_hrm` (private output, git-ignored) → close-out + review. Waiting for the owner to review it and choose an execution method. Prerequisites before executing: Wave 1 migration 0042 applied. The M3 approval engine now exists in the repo; the approved design still uses the simple approve action (swap later). Rehire candidates measured in `medi_hrm`: 116 name + date-of-birth groups with more than one `em_id`.

### Wave 2 BUILT (2026-11-21) — execution notes
Executed natively (all 10 plan tasks). **Migrations `0043` and `0044` are written, NOT applied** (0042 must be applied first; rehearse 0044 on a copy of the dev DB: it renumbers existing test employees to 1..n and creates one employment each). Tests written, **none run**. New/changed: `employment-category` and `hr-policy` features; `employee/rules/termRules.js` (pure), `employmentService` (Emp ID / Emp No / engage / issueNextTerm / endEmployment), `employmentRepository`, `probationService` + panel, renewals page + dialog, `former-person-picker`, term history, employee form/list/filters/edit page, nav group "Policy & renewals", 12 new rights, `database/seeds/employment-categories.js`. `scripts/hr-import/chain-report.mjs` ran once read-only (output git-ignored in `database/ops/hr-import/private/`).
- **Chain report results (medi_hrm, 4,899 people):** 818 have 2+ numbers; 2,872 have at least one flag (noisy ones: `doj_after_first_activity` 1,646 — probably `em_doj` is overwritten at conversions; `current_no_has_no_activity` 619; `current_no_missing_from_contracts` 579; `overlapping_terms` 213; `number_only_in_activity` 45; `gap_over_365_days` 15); **117 possible rehire groups (237 people)** with the same name + date of birth under different `em_id`.
- Rulings during execution: stage derived from category; probation 1:1 table; `postRetirementMonthsUsed` takes `{termMonths}` (exact) instead of dates; separate `employmentRepository`; `employeeRepository.insertAssignment` defaults the organization to the term's (so old callers still work); `insertEmployee` removed (terms are created by `employmentService`); status `CLOSED` can be shown but never chosen by hand; "worked here before" search is campus-wide-only (shows names across organizations); the same-ID rule needs an explicit Contract category after training.
- A worker agent updated the OLD employee tests (validation, service, form, filters, repository integration, clinic views, document repository, e2e fixtures) to the new numbering; see its report below if present. `v_clinic_employees` (migration 0041, untracked) still selects `employee_no` and `status`: with CLOSED terms it can now list the same person twice (closed + active); decide whether the clinic view should filter `status = 'ACTIVE'`.

- **Wave 2 final review done (fresh reviewer, no Critical findings).** Fixed in one pass (tests written, not run): an edit/transfer now locks the term and refuses if it was closed meanwhile; `engage` locks the person first (a double submit cannot open two employments); custodians named on a renewed (CLOSED) term still count as active (`listByIds.employment_active`); the clinic view `v_clinic_employees` (0041) hides CLOSED terms; three integration suites no longer look for `departments.campus_id`; category term length / total limit freeze once terms use the category, and a post-retirement category must carry its total limit; HR policy settings need the right for the whole campus.
- **Wave 2 deferred minors:** (1) a future-dated transfer followed by a renewal can set `effective_to` before `effective_from`; (2) term end for month-end starts is a day short vs HR habit (31 Aug + 6 months ends 27 Feb) — confirm; (3) trainee completion leaves the term `LEFT` (design call 7 said CLOSED/COMPLETED) and re-engagement clears the employment end, so the exit survives only in the audit; (4) overlap not checked for a rehire starting before the earlier employment ended; (5) two audit events per renewal (CREATE + TERM_ISSUED; the plan said one); (6) probation status is read before the lock; (7) the probation extension reason is free text in the audit row — may conflict with CLAUDE.md rule 6 (decide: drop it or make it a fixed list); (8) issue-term dialog and probation panel do not use SavingOverlay / RHF; (9) the Approve button is shown to anyone holding EDIT anywhere (server still refuses outside scope); (10) e2e renewals uses MySQL `CURDATE()` vs the app's Asia/Kolkata (possible off-by-one near midnight); (11) `db:seed` re-adds a default category that was renamed on screen; (12) a mistaken "left" cannot be undone (new employment instead) — owner to confirm; (13) no clinic-views test for the CLOSED filter; (14) rehearse migration 0044 on a copy (MySQL must accept the combined ALTER).

### Migrations APPLIED and seed run (2026-11-21)
Owner asked to run everything. Backup first: `D:\000-CHAMS\backup-chams-before-wave1-2.sql` (dev database `chams`, taken just before). `npm run db:migrate` applied 0042, 0043, 0044 (45 migrations in total; the combined ALTER in 0044 worked); `npm run db:seed` ran (admin left unchanged). Verified: 18 lookup tables, 5 policy categories, 5 `hr.*` settings, 72 + 12 new rights, the one existing test employee became Emp ID 1 / Emp No 1 (Permanent), both sequences = 1, `v_clinic_employees` works. 0041 was already applied; the CLOSED-term filter for the clinic view lives in 0044 (0041 was not edited). **Not done yet:** the legacy lookup import (`extract.mjs` review CSVs exist; `load.mjs --dry-run` then `--apply` after the owner reviews them) and all test runs.
Owner decisions the same day: (1) probation extension reason = a **fixed list** (training pending / review pending / absence / verification pending / other; the code goes in the audit trail) **plus** the typed days and an optional note kept on the probation record (`employee_probations.extension_reason`, `extension_note`; never in the audit trail); (2) a mistaken "left" cannot be undone, a new employment is used instead (confirmed); (3) month-end term ends stay as they are (31 Aug + 6 months ends 27 Feb) (accepted).

### Employee import plan written (2026-11-21)
`doc/plan/plan-hrm-employee-import.md` (8 tasks): org map + structure extract → structure load → migration 0045 (legacy number map, needs approval) → pure planning module (`employee-plan.js`, category/end-reason/mobile rules, chain rules R1–R4) → read-only extract of plans + HR decision templates → per-person transactional loader keeping legacy Emp ID/Emp No → reconciliation → runbook (freeze, rehearsal, cutover, rollback) + review. Scope this slice: person (name/mobile/email), employment, terms, placement, category, staff group, probation; everything else stays in `medi_hrm` until later slices. **Owner decisions needed before Task 4:** branch→organization for TMC and TSSH (TMCH→TMH, TDCH→TDC, TNC→TNC proposed); scope as above; import all 2,772 left employees; delete the dev test employee (Emp 1/No 1 collides with legacy 1/1); consultants not imported; rehire groups merged only on HR's explicit decision. Legacy facts: 4,899 people (2,127 active, 2,772 left), branches TMCH 4,764 / TMC 72 / TDCH 47 / TNC 15 / TSSH 1; CHAMS has 8 organizations and only 5 sample departments and 6 designations (legacy: 95 departments, 183 sections, 253 designations in use).
- Test status at that point: lint, unit (2,754) and integration (431) green; the Turbopack build fails on the Google-font module in this environment, so e2e was run through a temporary webpack config (`playwright.webpack.config.mjs` at the repo root — delete it after use).

### Employee import — owner answers (2026-11-21) and "Complete employee record"
Answers: TMCH→TMH, TDCH→TDC, TNC→TNC, **TMC→TMEDC, TSSH→QSS**; import all 2,772 left employees; delete the dev test employee before the first apply; rehire groups merged only on HR's explicit decision. **The owner wants complete employee records** (not only identity + employment). Proposed split: (1) core import (`plan-hrm-employee-import.md`, unchanged); (2) section slices, each = design + migration + screens + rights + import of that section: personal details (gender, date of birth, salutation, religion, blood group, phone), addresses (permanent / present with locality and PIN), qualifications and registrations (council, number, expiry), experience, family and languages, statutory and identity numbers (PF/ESI/UAN/PAN/Aadhaar/passport/licence), bank, salary and earnings/deductions. The last three groups are **sensitive**: they need `HR.SENSITIVE.VIEW` / `PAYROLL.VIEW` plus the user's sensitive-access switch, audited reads, and never appear in logs (CLAUDE.md rule 3, decision Q6). Open question put to the owner: which sections are in "complete", and the order.

### Still open
- **Trainee/NATS who finish and are re-engaged as Contract (policy: exit, re-apply, full recruitment): same Emp ID or new?** **CONFIRMED by user (2026-11-21): same Emp ID.** The re-engagement gap is limited by a **master setting (configurable, default max 30 days = 1 month)**; if the gap is longer, it counts as a rehire with a new Emp ID. (Earlier note: the first reply was ambiguous; now resolved.) Consequences: the trainee/NATS period and the Contract period share one Emp ID, with a recorded exit and re-engagement between them (trainee/NATS time still not counted toward the 1-year contract requirement for Permanent). A true rehire after separation still gets a new Emp ID. Still to ask: the maximum gap between finishing and re-engagement for the same Emp ID to apply.
- ~~Post-retirement contract: new Emp No every 6 months?~~ **CONFIRMED (2026-11-21): retirees get a NEW Emp ID at the first post-retirement contract, then a new Emp No every 6 months within it (max 3 years, 6 terms; then consultancy only, outside HRM).**
- Renewal/conversion approval chain (HOD → Head HR → management) and whether an interim approval is acceptable before M3.
- Which masters to import (referenced only vs everything cleaned), official spellings, and §8 items still unanswered (staff group master, manual override of Emp No).
- Leave, attendance, payroll, separation chapters of the policy (pp. 29–53) still to read; they drive leave-type and shift masters and separation reasons.
