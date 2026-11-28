# HRM Wave 1 — Lookup Masters Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> **Repo overrides (CLAUDE.md beat the generic workflow):** the user commits manually, so there are **no `git add` / `git commit` steps**. Tests are **written but not run** until the user approves (`doc/development/testing-standard.md` "Test policy"); every "run" step below says which command to give the user. The gates you do run yourself are `npm run lint` and `npm run build`.

**Goal:** Give HR 18 clean registration lookup masters (screens, permissions, audit) and a reviewed, repeatable import of the cleaned InteliQo data.

**Architecture:** One config-driven feature `src/features/hr-master/`, copied in shape from `src/features/doc-master/` (one service, one repository, one form/table, a config file that tells the masters apart; URL `/settings/hrm/masters/<key>`). A pure cleaning library plus a read-only extraction CLI produce per-master review CSVs the owner approves; a separate load CLI imports only approved rows, idempotently, keyed by `legacy_id`.

**Tech Stack:** Next.js 16 App Router (JavaScript), React 19, shadcn/ui, zod, React Hook Form, `mysql2/promise` (no ORM), vitest (+jsdom), Playwright; Node ≥ 24 for scripts (`mysql2` is already a dependency; **no new npm package**).

**Spec:** [`design-hrm-masters-and-numbering.md`](./design-hrm-masters-and-numbering.md) (approved 2026-11-21, Wave 1). Evidence and decisions: [`Memory.md`](./Memory.md). Wave 2 (stage/category/settings masters, `employments`, numbering) is a **separate plan** written after this one ships.

## Global Constraints

- Layering: Server Action → service (permission, zod, rules, `withTransaction()` + `auditService.record()` in the same transaction) → repository (SQL only, `conn = db` last arg, named columns, bounded lists).
- Master rows are **deactivated, never deleted**: `is_active TINYINT(1) NOT NULL DEFAULT 1`. Timestamps `DATETIME(3)` UTC. Table/column/index names per `doc/database/naming-standard.md` (`uk_<table>_<cols>`, `fk_<table>_<referenced>`).
- Masters are **campus-wide** lookups (`campus_id` on every row); rights are campus-wide only (`requireScope(...).all` else `errors.forbidden()`), exactly as `docMasterService`.
- Permission codes `HR.<MASTER>.ACCESS|VIEW|ADD|EDIT`, given to `SUPER_ADMIN` and `ADMIN` only (not `VIEWER`).
- UI strictly per `master-crud-pattern`: shadcn only, `Field`/`FieldLabel`/`FieldError`, compact spacing (`gap-1`, `text-xs`), `SavingOverlay`, `MasterInfoDialog`, `notifySaved/notifyError`, `loading.js` skeletons, light/dark and mobile.
- **Source DB `medi_hrm` is production: `SELECT`/`SHOW` only**, inside `SET SESSION TRANSACTION READ ONLY`, through a SELECT-only guard. Credentials come from `.env` (`LEGACY_DB_*`), never committed or printed. Other databases on the server are never touched.
- Names stored **trimmed, proper-case, de-duplicated case/space/punctuation-insensitively**; the column collation `utf8mb4_0900_ai_ci` enforces uniqueness case- and accent-insensitively.
- Only masters referenced by employees are imported by default; unused rows go to the review CSV for the owner to keep or drop.
- **Schema change needs approval:** show `0042_create_hr_lookup_masters.sql` to the user and wait before `npm run db:migrate`. No new npm dependency without approval.
- Gender stays the existing enum; departments, designations, organizations, campuses are reused, not re-imported.

## Review Focus

Failure modes the design implies that no single task's happy path covers (each gets a test in the named task):

1. **More than 1,000 localities** (≈1,235 are referenced by employees): a silent `LIMIT 1000` would hide rows. List cap is 5,000 and the page shows a notice when the cap is hit. → Task 4, 5.
2. **Same name, different parent** (a course name under two education levels; a district name under two states) is allowed, but the same name under the same parent is rejected case-, space- and punctuation-insensitively (`"EDANAD "` vs `"Edanad"`). → Task 1, 4.
3. **Parent state changes:** a parent cannot be deactivated while it has active children, and a child cannot be created or moved under an inactive parent. → Task 4.
4. **Re-running the import:** a second `--apply` changes nothing; a CSV row marked `drop` is not loaded; a child whose parent was dropped or unknown goes to the rejects report instead of failing the run or being attached to the wrong parent. → Task 6.
5. **Odd input:** names that are blank after trim, 151+ characters, Malayalam/accented text; a PIN code with letters, 5 or 7 digits, or a leading zero (`012345`) is rejected; a `kind` in the URL that is not one of the 18 keys is a 404, never SQL. → Task 4, 5.

## File Structure

```
database/migrations/0042_create_hr_lookup_masters.sql        18 tables + 72 permissions
src/features/hr-master/
  constants/hr-masters.js        HR_MASTERS config, getHrMaster, hrMasterPath, HR_MASTER_GROUPS
  repositories/hrMasterRepository.js
  services/hrMasterService.js
  validations/hr-master-validation.js
  actions/hr-master-actions.js
  components/hr-master-form.jsx  hr-masters-table.jsx  hr-master-info-dialog.jsx
  pages/hr-master-page.js  create-hr-master-page.js  edit-hr-master-page.js
  import/clean.js                pure cleaning functions (no I/O)
  import/legacy-map.js           legacy table/column map per master
  import/sql-guard.js            assertSelectOnly
  test/  integration/            vitest unit/component + MySQL integration
scripts/hr-import/extract.mjs    read-only extraction -> review CSVs
scripts/hr-import/load.mjs       approved CSV -> CHAMS tables (--dry-run | --apply)
src/app/(portal)/(settings)/settings/hrm/masters/[kind]/{page,new/page,[id]/edit/page}.js + loading.js files
e2e/hr-masters.spec.js
```

---

### Task 1: Cleaning library

**Files:** Create `src/features/hr-master/import/clean.js`, `src/features/hr-master/import/sql-guard.js`; Test `src/features/hr-master/test/clean.test.js`, `src/features/hr-master/test/sql-guard.test.js`.

**Interfaces:**
- Produces `normalizeName(raw: string): string` — trim, collapse inner whitespace, strip trailing `.,;-`.
- Produces `properCase(name: string): string` — Title Case; keeps an acronym allow-list upper/mixed (`MBBS, BSc, MSc, MD, MS, GNM, ANM, CBSE, ICSE, IB, KUHS, NIOS, ITI, DM, MCh, PhD, B.Ed`) and small words (`of, and, in, for, the`) lower except first.
- Produces `dedupeKey(name: string): string` — lowercase, letters/digits only (`"B.A"` and `"BA"` share a key).
- Produces `groupDuplicates(rows: {id, name, parentId?}[]): {key, parentId, members: {id, name}[]}[]` — groups with ≥ 2 members, same `parentId`.
- Produces `classifyIssues(raw: string): string[]` — any of `padded`, `double_space`, `all_caps`, `trailing_punctuation`, `empty`.
- Produces `SPELLING_FIXES: Record<string,string>` (lower-case key → corrected) seeded with `confomation→Confirmation`, `consultaion→Consultation`, `permenent→Permanent`, `housesurgency→House Surgency (CONFIRM)`; `proposeName(raw): {proposed, issues, fixedBySpelling}`.
- Produces `assertSelectOnly(sql: string): void` — throws unless the statement (after trimming/comments) starts with `SELECT` or `SHOW` and contains no `;` followed by another statement, `INTO OUTFILE`, `FOR UPDATE`, `LOCK`, `INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|CALL`.

- [ ] **Step 1: Write the failing tests (do not run)**
  `clean.test.js`: `normalizeName("  EDANAD  ")==="EDANAD"`, `normalizeName("KANNAN  KARA ")==="KANNAN KARA"`, `normalizeName("MHA ")==="MHA"`; `properCase("BSC NURSING")==="BSc Nursing"`, `properCase("MASTER OF COMPUTER APPLICATION")==="Master of Computer Application"`, `properCase("KERALA NURSING COUNCIL")==="Kerala Nursing Council"`; `dedupeKey("B.A")===dedupeKey("BA")`, `dedupeKey("IB(INTERNATIONAL BACCALAUREATE)")===dedupeKey("IB (INTERNATIONAL BACCALAUREATE)")`; `groupDuplicates` puts `AGRICULTURE` under parent 1 and parent 2 in **no** group but two `AGRICULTURE` under parent 1 in one group; `classifyIssues("EDANAD ")` contains `padded` and `all_caps`; `proposeName("CONFORMATION")` → `{proposed:"Confirmation", fixedBySpelling:true}`.
  `sql-guard.test.js`: accepts `SELECT 1`, `SHOW TABLES`, `select * from t -- c`; throws for `UPDATE t SET a=1`, `SELECT 1; DROP TABLE t`, `SELECT * FROM t FOR UPDATE`, `SELECT 1 INTO OUTFILE 'x'`, `CALL p()`, an empty string, and `/* */ DELETE FROM t`.
- [ ] **Step 2: Implement the functions above** in the two files (pure, no imports from `server-only`). Approach: regex/word-list; no external library.
- [ ] **Step 3: Verify** `npm run lint` passes. Tell the user: `npx vitest run src/features/hr-master/test/clean.test.js src/features/hr-master/test/sql-guard.test.js` (not run by me).

---

### Task 2: Legacy map and read-only extraction CLI

**Files:** Create `src/features/hr-master/import/legacy-map.js`, `scripts/hr-import/extract.mjs`, `database/ops/hr-import/.gitkeep`; Modify `.env.example` (add `LEGACY_DB_HOST`, `LEGACY_DB_PORT`, `LEGACY_DB_USER`, `LEGACY_DB_PASSWORD`, `LEGACY_DB_NAME=medi_hrm` with empty values and a comment "read-only account; production"); Test `src/features/hr-master/test/legacy-map.test.js`.

**Interfaces:**
- Produces `LEGACY_MAP: Record<masterKey, { table, idCol, nameCol, parentKey?, parentCol?, extraCol?, usage: {table, column}[] }>` for the 18 keys (below). `usage` lists the employee-side columns that reference it, used to count references.
- Consumes `assertSelectOnly` (Task 1), `proposeName`, `groupDuplicates`, `classifyIssues`.
- Produces review files `database/ops/hr-import/<key>.review.csv` with columns `legacy_id,parent_legacy_id,original,proposed,extra,issues,used_by,action,note`; `action` is pre-filled `keep` (used, no duplicate), `merge:<legacy_id>` (a duplicate of the lowest-id used member), `review` (unused or ambiguous). Also `summary.csv` (per master: rows, used, duplicate groups, issues). The CLI never writes outside `database/ops/hr-import/`.

Legacy map (from the 2026-11-21 inventory of `medi_hrm`; column names verified):
`salutations hrm_salutation(sa_code,sal_name) ← hrm_emp_master.em_salutation` · `blood-groups bloodgroup(group_slno,group_name) ← hrm_emp_master.blood_slno, hrm_emp_personal.em_bloodgroup` · `religions hrm_religion(relg_slno,relg_name) ← hrm_emp_master.hrm_religion, hrm_emp_personal.em_religion` · `nationalities hrm_nation(nat_slno,nat_name) ← hrm_emp_personal.em_nationality` · `states hrm_state(state_slno,state_name,parent nationalities via state_nat_slno)` · `districts hrm_district(dist_slno,dist_name,parent states via dist_state_slno)` · `localities hrm_region(reg_slno,reg_name,parent districts via reg_dist_slno,extra reg_pincode) ← hrm_emp_master.em_region, hrm_emp_master.hrm_region2, hrm_emp_personal.em_region, hrm_emp_personal.hrm_region2` · `education-levels hrm_mast_education(edu_slno,edu_desc) ← hrm_emp_qual.em_education` · `qualifications hrm_qualification(qual_slno,qual_name)` (no employee reference found: all rows `review`) · `courses hrm_mast_course(cour_slno,cour_desc,parent education-levels via edu_slno) ← hrm_emp_qual.em_course` · `specializations` source chosen in Step 3 · `boards hrm_board(board_slno,board_name) ← hrm_emp_qual.em_board` · `universities hrm_university(unver_slno,unver_name) ← hrm_emp_qual.em_univ_institute` · `registration-councils hrm_emp_registrationtype(reg_id,registration_name) ← hrm_emp_qual.em_reg_type` · `banks bank_master(bankmast_slno,bankmast_name) ← hrm_emp_personal.em_bank` · `grades grade(grade_slno,grade_desc) ← hrm_emp_pfesi.em_grade` · `doctor-types doctor_type(doctype_slno,doctype_desc) ← hrm_emp_master.em_doc_type` · `staff-groups institution_type(inst_slno,inst_emp_type) ← hrm_emp_master.em_institution_type`.

- [ ] **Step 1: Write the failing test (do not run)** `legacy-map.test.js`: the map has exactly the 18 keys of `HR_MASTERS` (import the key list from the constant written in Task 4 — until then a literal array in this test); each entry has `table, idCol, nameCol` as identifier-safe strings (`/^[a-z_]+$/`); every `parentKey` is another key in the map.
- [ ] **Step 2: Implement `legacy-map.js`** as plain data. For `specializations` set `table: null` and a comment "decided in Step 3".
- [ ] **Step 3: Write `extract.mjs`.** Open one connection from `LEGACY_DB_*`, `SET SESSION TRANSACTION READ ONLY`, route **every** query through `assertSelectOnly`. For `specializations`, count how many distinct `hrm_emp_qual.em_specialization` values exist in `hrm_specialized.spec_slno` versus `hrm_mast_specializtion.spec_slno`; use the table that contains all referenced ids; if neither does, stop and print both counts (the owner decides). Specializations are imported **flat** (no course parent): duplicates across courses merge into one row by `dedupeKey`. Write the CSVs and `summary.csv`; print counts only (no employee data, no secrets).
- [ ] **Step 4: Verify** `npm run lint`. Tell the user: `node scripts/hr-import/extract.mjs` (read-only against `medi_hrm`; needs `LEGACY_DB_*` in `.env`) then open the CSVs in `database/ops/hr-import/` to review. **Owner action:** edit `action`/`proposed` columns; the load step reads only these CSVs.

---

### Task 3: Migration — 18 lookup tables and permissions

**Files:** Create `database/migrations/0042_create_hr_lookup_masters.sql`; Test `src/features/hr-master/integration/hr-master-schema.test.js`.

**Interfaces:** Produces tables (all `campus_id BIGINT UNSIGNED NOT NULL` FK `campuses`, `name VARCHAR(150) NOT NULL`, `is_active`, `legacy_id BIGINT UNSIGNED NULL` with `uk_<table>_legacy_id`, `created_at/updated_at/created_by/updated_by`):
`salutations, blood_groups, religions, nationalities, education_levels, qualifications, specializations, boards, universities, registration_councils, banks, grades, doctor_types, staff_groups` — `UNIQUE (campus_id, name)`.
Parent tables: `states(nationality_id)`, `districts(state_id)`, `localities(district_id, pincode CHAR(6) NULL)`, `courses(education_level_id)` — parent column `NOT NULL` with `fk_<table>_<parent>`; `UNIQUE (<parent>_id, name)`; index `idx_<table>_campus`.
Permissions: 72 rows `HR.<KEY>.ACCESS|VIEW|ADD|EDIT` (`SALUTATION, BLOOD_GROUP, RELIGION, NATIONALITY, STATE, DISTRICT, LOCALITY, EDUCATION_LEVEL, QUALIFICATION, COURSE, SPECIALIZATION, BOARD, UNIVERSITY, REGISTRATION_COUNCIL, BANK, GRADE, DOCTOR_TYPE, STAFF_GROUP`), module `HR`, granted to `SUPER_ADMIN` and `ADMIN` with `INSERT IGNORE`. Header comment states what/why/tables, per `migration-standard.md`.

- [ ] **Step 1: Write the integration test (do not run)** `hr-master-schema.test.js` (uses the `chams_test` DB harness already used by `doc-master-repository.test.js`): all 18 tables exist; inserting two rows with names `"Edanad"` and `"EDANAD"` under the same district fails with a duplicate-key error; the same name under two different districts succeeds; a `localities.pincode` of 7 chars is rejected by `CHAR(6)`; each of the 72 permission codes exists and `ADMIN` holds them.
- [ ] **Step 2: Write the migration.**
- [ ] **Step 3: GATE — show the migration file to the user and wait for approval.** Then tell the user `npm run db:migrate` (not run by me).

---

### Task 4: Config, repository, validation, service

**Files:** Create `constants/hr-masters.js`, `repositories/hrMasterRepository.js`, `validations/hr-master-validation.js`, `services/hrMasterService.js`; Test `test/hr-master-validation.test.js`, `test/hr-master-service.test.js`, `integration/hr-master-repository.test.js`.

**Interfaces:**
- `HR_MASTERS: Record<key, {key, table, permission, group, title, singular, plural, lead, namePlaceholder, parent: null | {key, column, label}, extra: null | {column, label, header, help, pattern: RegExp, message}, info: {whatIsIt, whatItsFor, example}}>`; keys are the 18 URL segments (`salutations`, `blood-groups`, …); `HR_MASTER_GROUPS = [{key:"personal",label:"Personal"},{key:"education",label:"Education"},{key:"employment",label:"Employment"}]` (personal: salutations, blood-groups, religions, nationalities, states, districts, localities; education: education-levels, qualifications, courses, specializations, boards, universities, registration-councils; employment: grades, doctor-types, staff-groups, banks); `getHrMaster(key)` returns `null` for unknown keys (`Object.hasOwn`); `hrMasterPath(master) => "/settings/hrm/masters/" + master.key`. `locality.extra` = pincode, pattern `/^[1-9][0-9]{5}$/`, message "Enter a 6-digit PIN code that does not start with 0."
- Repository (all take `master` from config, never from input; `conn = db` last): `listRows(master, campusId, conn): Promise<Row[]>` (`LIMIT 5000`, ordered by name, joins parent name when `master.parent`), `getRow(master, id, conn)`, `findByName(master, campusId, name, parentId, conn)`, `listParentOptions(master, campusId, conn): Promise<{id,name,isActive}[]>`, `countActiveChildren(master, id, conn): Promise<number>` (sums the masters whose `parent.key === master.key`), `insertRow(master, d, conn): Promise<insertId>`, `updateRow(master, id, d, conn)`. `Row = {id, campus_id, name, parent_id, parent_name, extra, is_active}`.
- Validation: `createHrMasterSchema = z.object({ name: trimmed, 1–150, parentId: positive int | null | undefined, extra: trimmed string ≤ 20 | null | undefined })`; `updateHrMasterSchema = create + isActive: boolean`. Unknown keys are stripped.
- Service `hrMasterService`: `list(actor,key)`, `get(actor,key,id)`, `parentOptions(actor,key)`, `create(actor,key,input)`, `update(actor,key,id,input)`. Order: `masterOf(key)` (404 `HR_MASTER_NOT_FOUND`) → `requireCampusWide(actor, permission.VERB)` → parse → rules → `withTransaction` write + `audit` (`HR_MASTER_CREATED` / `HR_MASTER_UPDATED`, `entityType: master.key`). Rules: parent required iff `master.parent`; parent row must be in the actor's campus and active; `extra` validated against `master.extra.pattern`; duplicate name (same parent) → `errors.conflict("A <singular> with this name already exists.")`; deactivating a row with active children → conflict "Deactivate or move its <children> first."; a row of another campus is "not found".

- [ ] **Step 1: Write the tests (do not run)** modelled on `doc-master-validation.test.js` / `doc-master-service.test.js` / `doc-master-repository.test.js`:
  - validation: name trimmed, `"   "` → "Enter a name.", 151 chars rejected, Malayalam name accepted, unknown keys (`table`, `id`) dropped, `parentId: "5"` rejected.
  - service (repositories mocked): unknown key → `HR_MASTER_NOT_FOUND`; missing `.ADD` → forbidden; non-campus-wide scope → forbidden; child without parent → rejected; parent inactive → rejected; duplicate name same parent → conflict, same name other parent → ok; locality PIN `"012345"`, `"12345"`, `"1234567"`, `"12A456"` rejected, `"682001"` accepted; deactivating a state with an active district → conflict; audit called once per write with `entityType` = key and inside the transaction; row of another campus → not found.
  - integration: >1,000 inserted localities all returned by `listRows` (Review Focus 1); trailing-space duplicate rejected by the unique key; `findByName` is case-insensitive; `countActiveChildren` counts only active children.
- [ ] **Step 2: Implement** the four files per the interfaces. The config file is the only place that names tables/columns; every SQL string interpolates only `master.table`, `master.parent.column`, `master.extra.column`.
- [ ] **Step 3: Verify** `npm run lint`. Tell the user the vitest commands (not run by me).

---

### Task 5: Actions, screens, routes, navigation

**Files:** Create `actions/hr-master-actions.js`, `components/hr-master-form.jsx`, `components/hr-masters-table.jsx`, `components/hr-master-info-dialog.jsx`, `pages/hr-master-page.js`, `pages/create-hr-master-page.js`, `pages/edit-hr-master-page.js`, the six route files under `src/app/(portal)/(settings)/settings/hrm/masters/[kind]/` (`page.js`, `loading.js`, `new/page.js`, `new/loading.js`, `[id]/edit/page.js`, `[id]/edit/loading.js`) mirroring `src/app/(portal)/(doc)/doc/masters/[kind]/`; Modify `src/constants/nav.js` (Settings module: add groups "HRM · Personal", "HRM · Education", "HRM · Employment" with one item per master, `access: "HR.<MASTER>.ACCESS"`; `/settings/hrm/masters` is already under prefix `/settings`, and the module `permissionPrefixes` include each master's `HR.<MASTER>.` so an HR-only role can open it). **Moved 2026-11-21:** originally built under the HRM module at `/hr/masters/<key>`; now under Settings → HRM settings; Test `test/hr-master-form.test.jsx`, `test/hr-masters-table.test.jsx`, `e2e/hr-masters.spec.js`.

**Interfaces:**
- Actions: `createHrMasterAction(key, data)`, `updateHrMasterAction(key, id, data)` — each `runAction(actor => one service call)` + `revalidatePath(hrMasterPath(master))`.
- Form props `{ master, row?, parents? }`; parent masters render a shadcn `Select` + `Controller` of `parents` (active only on create; current parent always shown on edit); `extra` renders an `Input`; edit shows the `Active` checkbox. Table columns: name, parent (if any), extra (if any), status badge, row actions (Edit only, no delete). When the list length equals the cap (5,000) the page shows a notice "Showing the first 5,000 — use the search box" (Review Focus 1).
- Page behaviour: unknown `kind` → `notFound()`; edit catches `HR_MASTER_NOT_FOUND` → `notFound()`; list page has `BackButton` to `/hr`.

- [ ] **Step 1: Write tests (do not run)** modelled on the doc-master component tests: form shows no parent field for `salutations` and a parent `Select` for `districts`; submit calls `createHrMasterAction("districts", { name, parentId, extra: null })`; PIN error text shows for `"12345"`; edit shows Active; table renders parent column only for parent masters and the cap notice only at 5,000 rows; e2e: sign in as admin, open `/settings/hrm/masters/religions`, add "Test Faith", see it in the list, edit, deactivate; `/settings/hrm/masters/nope` is a 404; a user without `HR.RELIGION.VIEW` gets forbidden.
- [ ] **Step 2: Implement** actions, components, pages, routes (two-line `loading.js` using `MasterListSkeleton` / `MasterFormSkeleton`), nav groups. Each master's `info` copy is real text with an example (written in `hr-masters.js` in Task 4).
- [ ] **Step 3: Verify** `npm run lint` and `npm run build` both pass; report results. Tell the user the vitest/e2e commands (not run by me). Do **not** modify the login page.

---

### Task 6: Load tool (approved CSV → CHAMS tables)

**Files:** Create `scripts/hr-import/load.mjs`, `src/features/hr-master/import/load-plan.js` (pure planning), `src/features/hr-master/import/csv.js` (parse/write, quotes and commas, no new package); Test `test/load-plan.test.js`, `test/csv.test.js`, `integration/hr-master-load.test.js`.

**Interfaces:**
- `parseCsv(text: string): Record<string,string>[]` and `toCsv(rows, columns): string`.
- `buildLoadPlan(masterKey, rows, existing: {legacyId, id}[], parentIdByLegacy: Map): { inserts: Insert[], updates: Update[], skips: Skip[], rejects: {row, reason}[] }` — `action=keep` → insert/update by `legacy_id`; `merge:<id>` → skip, and the merged id maps to the survivor so children can resolve; `drop` / `review` → skip; a child whose parent legacy id has no CHAMS id (dropped, unknown) → reject `parent_not_loaded`; `proposed` empty or >150 chars → reject; a `proposed` whose `dedupeKey` collides with another kept row of the same parent → reject `duplicate_after_clean`.
- CLI: `node scripts/hr-import/load.mjs [--master <key>|--all] [--dry-run|--apply]`; default is `--dry-run`. Order is parents before children (nationalities → states → districts → localities; education-levels → courses). `--apply` runs one transaction per master via the CHAMS pool, writes `database/ops/hr-import/<key>.load-report.csv` (inserted / updated / skipped / rejected with reasons) and prints a reconciliation line `in = inserted + updated + skipped + rejected`. The CLI only ever reads the review CSVs and writes the CHAMS DB; it never connects to `medi_hrm`. It records one audit event `HR_MASTER_IMPORTED` per master (actor = a system actor named in the CLI header; no secrets).

- [ ] **Step 1: Write tests (do not run)**: csv round-trip with commas, quotes and Malayalam; `buildLoadPlan` covers keep/merge/drop/review, parent-not-loaded, duplicate-after-clean, empty `proposed`, and that `merge` children resolve to the survivor; integration: running apply twice gives zero inserts and zero updates the second time (Review Focus 4); a `drop` row is absent; counts reconcile; a locality with `proposed` `"Edanad"` and a second `"EDANAD"` under the same district yields one row and one reject.
- [ ] **Step 2: Implement** the three files.
- [ ] **Step 3: Verify** `npm run lint`. Tell the user: `node scripts/hr-import/load.mjs --all --dry-run` first, review the load reports, then `--apply` only on their go-ahead.

---

### Task 7: Close-out

**Files:** Modify `Version.MD` (new entry, next version/build per the heading format), `doc/plan/phase-1-platform-foundation.md` (M6 checklist: Wave 1 done), `doc/plan/open-questions.md` (record the designer's calls from the design doc), `doc/plan/Memory.md` (status + what to do next); Create `doc/database/` data-dictionary note for the 18 tables if the existing dictionary file lists tables (follow its format).

- [ ] **Step 1: Update the four docs** as above; mention `hr-master` in `.claude/skills/master-crud-pattern/SKILL.md` as the second config-driven example (one line).
- [ ] **Step 2: Final gates** `npm run lint` and `npm run build` pass; report.
- [ ] **Step 3: Hand over** a summary to the user: what was added, the commands to run (`db:migrate` after approval, tests, `extract`, `load --dry-run`), and that Wave 2 needs its own plan and approval.

---

## Self-review (done 2026-11-21)

- **Spec coverage:** wave 1 list of 18 masters → Tasks 3–5; cleaning and sign-off by CSV → Tasks 1–2; idempotent import keyed by legacy id, dry-run, reconciliation → Task 6; permissions, audit, campus-wide → Tasks 3–4; docs/version → Task 7. Wave 2 items (stage/category/staff-group-with-rules, settings, employments, numbering, renewal action, number-chain dry run) are **deliberately outside this plan**.
- **Interfaces:** `HR_MASTERS`, `getHrMaster`, `hrMasterPath`, `assertSelectOnly`, `proposeName`, `buildLoadPlan`, `LEGACY_MAP` are defined once and used by the same names later.
- **Staff group** here is only the plain lookup (name); its Wave 2 role with rules is separate.
- **Open assumption flagged:** `qualifications` has no employee reference in `medi_hrm`; the extractor marks all rows `review` and the owner decides whether to keep the master.
