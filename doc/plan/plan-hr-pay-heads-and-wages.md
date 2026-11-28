# Earn types, Pay heads and Employee wages Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Two HRM master screens (Earn types, Pay heads) and a sensitive Wages screen where HR keeps each Emp No's dated pay lines.

**Architecture:** Three new feature folders (`earn-type`, `pay-head`, `wage`) built to the repo's layering (Server Action -> service -> repository). Earn types and pay heads follow the `employment-category` master exactly. Wages follow the `profile` sensitive-data contract: role right **and** the user's `sensitive_access` switch, reads audited without values, pay lines append-only.

**Tech Stack:** Next.js 16 App Router (JS), MySQL 8 via `mysql2/promise`, zod, React Hook Form, shadcn/ui, TanStack Table, Vitest. No new npm package.

**Spec:** `doc/plan/design-hr-pay-heads-and-wages.md` (approved 2026-11-24). Read it first; section numbers below refer to it.

## Global Constraints

- **Tests: write them all, run none.** `npm test`, `test:integration`, `test:e2e`, `test:all` are NOT run until the user approves (CLAUDE.md). Where TDD says "run to see it fail / pass", the check here is `npm run lint` (and `npm run build` where stated). Never open a browser or Playwright.
- **No git add / commit.** The user commits manually. **Do not apply migrations** (`db:migrate`); write `0072` and say it is unapplied.
- No new npm package. shadcn/ui and theme tokens only; no hard-coded hex; strict shadcn `Field`/`FieldLabel`/`FieldError`; no native `<select>`.
- JavaScript only, no classes. `const` by default. `async`/`await`, no `.then()`.
- Money is `DECIMAL(12,2)`; the pool has `decimalNumbers: false`, so an amount is a **string** end to end; all arithmetic is in integer **cents**. Never `Number(amount)` for sums.
- Employees are shown by **Emp No only**; never the Emp ID (`employments.emp_id`).
- An amount is a **monthly rupee** figure; the UI says "per month". No per-day or percentage lines.
- Audit rows record head id, action (`ADDED`/`CHANGED`/`ENDED`/`VOIDED`/`COPIED`) and dates — **never an amount, total or percentage**. Reads write one `SENSITIVE_READ` row (`fields: ["salary"]`).
- No statutory rate, ceiling or slab anywhere in code (spec section 2).
- Lists are paginated/bounded. Works in light, dark and mobile. Every mutating form shows an offline state and disables submit (`useOnlineStatus()`).
- Money-sensitive routes and actions go through `runAction`; the **service** authorizes (permission + scope).

## Review Focus

Failure modes the spec implies; each has a test in the owning task.

1. **Cent-exact sums** — `1500.10 + 2000.20` shows `3500.30`; an amount with 3 decimals, `0`, negative, text or more than 10 integer digits is refused (Task 2, 5).
2. **A change while an Upcoming line exists** — changing, ending or voiding a head that has a future-dated line behaves per spec 3.3 and never leaves two open lines (Task 7).
3. **A closed or left term** — the detail opens read-only, lines are read as ending at the term end, every write is refused (Task 2, 6, 7).
4. **A user with the role right but the switch off, or an editor without read** — detail is `{ restricted: true }`, the list shows no "Pay lines" figure, no amount reaches an error message or audit row (Task 6, 7).
5. **Two people change the same head at once** — the term row lock makes the second one a `CONFLICT`; never two open lines (Task 7, integration).
6. **No lines at all** — Gross is `0.00`, the 50% indicator is absent (no divide by zero) (Task 2, 9).

---

### Task 1: Rights, migration, seed rows

**Files:**
- Create: `database/migrations/0072_create_earn_types_pay_heads_and_pay_lines.sql`
- Create: `database/seeds/earn-types.js`
- Modify: `database/seed.js` (import + call after `seedEmploymentCategories`, line ~124)
- Modify: `src/constants/permission-catalogue.js` (PERMISSIONS, `PERMISSION_MODULES` hr menus, `SENSITIVE_PERMISSIONS`)
- Modify: `src/constants/nav.js` (Settings `permissionPrefixes`: add `"HR.EARNTYPE."`, `"HR.PAYHEAD."`)
- Test: `src/features/wage/integration/wage-schema.test.js`, update `src/constants/test/permission-catalogue.test.js`

**Interfaces:**
- Produces: tables `earn_types`, `pay_heads`, `employee_pay_lines` (columns below); rights `HR.EARNTYPE.{ACCESS,VIEW,ADD,EDIT}`, `HR.PAYHEAD.{ACCESS,VIEW,ADD,EDIT}`, `HR.WAGE.ACCESS`, `PAYROLL.EDIT`; `seedEarnTypes(conn, campusId)` and `EARN_TYPES` exported from `database/seeds/earn-types.js`.

- [ ] **Step 1: Write the tests.** Schema test (real MySQL, style of `employment-category-schema.test.js`): the campus has the three earn types `Fixed wages`/`EARNING`, `Earnings`/`EARNING`, `Deductions`/`DEDUCTION`; a second earn type with the same name in the campus (any case) is refused `ER_DUP_ENTRY`; `kind` outside the enum is refused; a pay head with the same name twice is refused; `employee_pay_lines` refuses `amount = 0`, a negative amount and `effective_to < effective_from`; `amount` round-trips `1234.50` as the string `"1234.50"`; a row with `voided_at` set and `voided_by` NULL is refused; the three new HR rights and `PAYROLL.EDIT` exist and `SUPER_ADMIN`, `ADMIN` hold them, `VIEWER` does not. Catalogue test: `PAYROLL.EDIT` is in `SENSITIVE_PERMISSIONS`; `HR.WAGE.ACCESS`, `HR.EARNTYPE.ACCESS`, `HR.PAYHEAD.ACCESS` are catalogue codes; the HRM menus list `HR.EARNTYPE`, `HR.PAYHEAD`, `HR.WAGE`.
- [ ] **Step 2: Write migration `0072`** (header comment in the style of `0043`: what/why/tables). Tables, all `ENGINE=InnoDB utf8mb4_0900_ai_ci`, ids `BIGINT UNSIGNED AUTO_INCREMENT`:
  - `earn_types(campus_id FK campuses, name VARCHAR(150), kind ENUM('EARNING','DEDUCTION'), is_active TINYINT(1) DEFAULT 1, legacy_id BIGINT UNSIGNED NULL UNIQUE, created_at/updated_at DATETIME(3), created_by/updated_by)`; `UNIQUE (campus_id, name)`.
  - `pay_heads(campus_id FK, earn_type_id FK earn_types, name VARCHAR(150), nature ENUM('FIXED','VARIABLE') DEFAULT 'FIXED', is_code_wage, in_pf_wages, in_esi_wages, in_pt_base, in_lwf_base, in_tds_taxable, in_bonus_base, in_gratuity_base TINYINT(1) DEFAULT 0, is_active, legacy_id UNIQUE, audit columns)`; `UNIQUE (campus_id, name)`; index on `earn_type_id`.
  - `employee_pay_lines(employee_id FK employees, pay_head_id FK pay_heads, amount DECIMAL(12,2), effective_from DATE, effective_to DATE NULL, voided_at DATETIME(3) NULL, voided_by BIGINT UNSIGNED NULL, created_at DATETIME(3), created_by)`; `CHECK (amount > 0)`, `CHECK (effective_to IS NULL OR effective_to >= effective_from)`, `CHECK ((voided_at IS NULL) = (voided_by IS NULL))`; `INDEX (employee_id, pay_head_id, effective_from)`.
  - Rights as in the Interfaces block with descriptions in the style of `0043`; `PAYROLL.EDIT` description "Add, change, end, void and copy employee pay lines (sensitive: also needs the sensitive-data switch; grant with PAYROLL.VIEW)". Insert the three earn types for every existing campus (`INSERT IGNORE ... SELECT FROM campuses`). Grant all new rights to `SUPER_ADMIN`, `ADMIN` via `INSERT IGNORE INTO role_permissions` as `0043` does.
- [ ] **Step 3: Seed + catalogue.** `database/seeds/earn-types.js` mirrors `seeds/employment-categories.js` (`INSERT IGNORE`, same three rows). Add the rights to `PERMISSIONS` (descriptions identical to the migration), add menus `{code:"HR.EARNTYPE",label:"Earn types"}`, `{code:"HR.PAYHEAD",label:"Pay heads"}`, `{code:"HR.WAGE",label:"Wages"}` to the HRM module, add `"PAYROLL.EDIT"` to `SENSITIVE_PERMISSIONS`, and the two Settings prefixes in `nav.js`.
- [ ] **Step 4: Verify** `npm run lint` passes. Do not run `db:migrate`.

---

### Task 2: Money and pay-line rules (pure)

**Files:**
- Create: `src/features/wage/rules/payLineRules.js`
- Test: `src/features/wage/test/pay-line-rules.test.js`

**Interfaces** (all pure, no I/O). A *line* is `{ id, payHeadId, headName, kind: "EARNING"|"DEDUCTION", isCodeWage: boolean, amount: string, effectiveFrom: "YYYY-MM-DD", effectiveTo: string|null, voidedAt: string|null }`.
- Produces:
  - `toCents(amount: string): number | null` — accepts `/^\d{1,10}(\.\d{1,2})?$/`, returns integer cents, `null` for anything else or zero.
  - `fromCents(cents: number): string` — always two decimals (`"3500.30"`).
  - `readEnd(line, term): string | null` — the day the line stops being in force: `effectiveTo`, but for a term whose `status !== "ACTIVE"` no later than `term.leftOn ?? term.termEnd` (whichever is set) when `effectiveTo` is later or null. `term = { status, termEnd, leftOn }`.
  - `isCurrent(line, term, today): boolean` — not voided, `effectiveFrom <= today`, and `readEnd` is null or `>= today`.
  - `isUpcoming(line, term, today): boolean` — not voided, `effectiveFrom > today`, term ACTIVE.
  - `summarize(lines, term, today): { current: Line[], upcoming: Line[], history: Line[], grossCents: number, recoveriesCents: number }` — `history` = every other line including voided; gross = current EARNING sum, recoveries = current DEDUCTION sum.
  - `wagesShare(current: Line[]): { percent: number, belowHalf: boolean } | null` — code-wage cents / gross cents x 100 (one decimal), `null` when gross is 0.

- [ ] **Step 1: Write the tests**, with these cases and the spec's values: `toCents("1500.10")` is `150010`; `"0"`, `"0.00"`, `"-5"`, `"12.345"`, `"abc"`, `""`, `"12345678901"` are `null`; `fromCents(150010 + 200020)` is `"3500.30"`; `fromCents(5)` is `"0.05"`; a line open and started yesterday is current; one starting tomorrow is upcoming and not current; one ended yesterday is history; a voided line is only history; for a `LEFT` term with `leftOn` 10 days ago a line with `effectiveTo` null is **not** current and `readEnd` returns that `leftOn`; for a `CLOSED` term `termEnd` is used; gross sums only current earnings and recoveries only current deductions (cent-exact, three decimals-free); `wagesShare` is `{percent: 60, belowHalf: false}` for basic 6000 of gross 10000, `{percent: 40, belowHalf: true}` for 4000 of 10000, and `null` for no lines.
- [ ] **Step 2: Implement** the functions above in `payLineRules.js`. Dates compare as `YYYY-MM-DD` strings (as `termRules.js` does). Reuse `campusToday` from `@/features/employee/rules/termRules` only in callers, not here.
- [ ] **Step 3: Verify** `npm run lint`.

---

### Task 3: Earn types master

**Files:**
- Create under `src/features/earn-type/`: `constants/kinds.js`, `validations/earn-type-validation.js`, `repositories/earnTypeRepository.js`, `services/earnTypeService.js`, `actions/earn-type-actions.js`, `components/earn-type-form.jsx`, `components/earn-types-table.jsx`, `components/earn-type-info-dialog.jsx`, `pages/earn-type-page.js`, `pages/create-earn-type-page.js`, `pages/edit-earn-type-page.js`
- Create routes `src/app/(portal)/(settings)/settings/hrm/earn-types/{page.js,loading.js,new/page.js,new/loading.js,[id]/edit/page.js,[id]/edit/loading.js}` (copy the shape of `.../hrm/categories/`)
- Modify: `src/constants/nav.js` (HRM settings group item `{title:"Earn types", url:"/settings/hrm/earn-types", icon:<a lucide icon already imported or add one>, access:"HR.EARNTYPE.ACCESS"}`)
- Test: `src/features/earn-type/test/{earn-type-validation,earn-type-service}.test.js`, `.../earn-types-table.test.jsx`, `.../earn-type-form.test.jsx`

**Interfaces:**
- Consumes: pattern files of `src/features/employment-category/` (copy structure, not code); `dedupeKey` from `@/features/hr-master/import/clean`.
- Produces:
  - `EARN_KINDS = ["EARNING","DEDUCTION"]`, `EARN_KIND_LABELS = { EARNING: "Earning", DEDUCTION: "Deduction" }`.
  - `createEarnTypeSchema = z.object({ name, kind })`, `updateEarnTypeSchema = createEarnTypeSchema.extend({ isActive: z.boolean() })` (`name` rules as in the employment-category schema).
  - `earnTypeService.{list(actor), get(actor,id), listActive(actor), create(actor,input), update(actor,id,input)}`; rows `{ id, campus_id, name, kind, is_active }`. `listActive` has no permission check (the caller is already authorized, like `listActiveByStages`).
  - repository: `listRows(campusId)`, `getRow(id)`, `getRowForUpdate(id, conn)`, `listActive(campusId)`, `findByName(campusId, name, conn)`, `countHeads(id, { onlyActive }, conn)`, `insertRow(d, conn)`, `updateRow(id, d, conn)`.

- [ ] **Step 1: Write the tests.** Service (style of `employment-category-service.test.js`; mock the repository): `authorizationCases` for `list` (`HR.EARNTYPE.VIEW`), `create` (`ADD`), `update` (`EDIT`), each campus-wide (a scoped right is refused); create audits `CREATE` with `entityType: "earn_types"` in the same transaction `TX`; duplicate name (case/space/punctuation) is `409`; `update` refuses a **kind change** while `countHeads(id) > 0` and refuses **deactivating** while `countHeads(id,{onlyActive:true}) > 0`, both as `CONFLICT`; not found / other campus is `EARN_TYPE_NOT_FOUND` 404. Validation: name trimmed and required, kind must be one of the two. Table test: shows name, `Earning`/`Deduction` badge, `Active`/`Inactive`. Form test: required-name error, kind select, submit disabled while offline and while pending.
- [ ] **Step 2: Implement** all files per the interfaces, following `master-crud-pattern` (form with `SavingOverlay` and `MasterInfoDialog` copy: *what it is* "A group of pay items that are either earned or deducted"; *example* `Fixed wages (Earning)`, `Earnings (Earning)`, `Deductions (Deduction)`). List page: `requirePagePermission(actor,"HR.EARNTYPE.ACCESS")`, `BackToSettingsButton`, add/edit buttons gated by `holdsAnywhere(actor, "HR.EARNTYPE.ADD"/".EDIT")`. Actions `createEarnTypeAction`, `updateEarnTypeAction` revalidate `/settings/hrm/earn-types`.
- [ ] **Step 3: Verify** `npm run lint`.

---

### Task 4: Pay heads master

**Files:**
- Create under `src/features/pay-head/`: `constants/treatments.js`, `validations/pay-head-validation.js`, `repositories/payHeadRepository.js`, `services/payHeadService.js`, `actions/pay-head-actions.js`, `components/{pay-head-form,pay-heads-table,pay-head-info-dialog}.jsx`, `pages/{pay-head-page,create-pay-head-page,edit-pay-head-page}.js`
- Create routes `src/app/(portal)/(settings)/settings/hrm/pay-heads/...` (same six files as Task 3)
- Modify: `src/constants/nav.js` (item `Pay heads`, `/settings/hrm/pay-heads`, `access: "HR.PAYHEAD.ACCESS"`)
- Test: `src/features/pay-head/test/{pay-head-validation,pay-head-service}.test.js`, `.../pay-heads-table.test.jsx`, `.../pay-head-form.test.jsx`, `src/features/pay-head/integration/pay-head-repository.test.js`

**Interfaces:**
- Consumes: `earnTypeService.listActive(actor)` for the form's earn type list. The head service does **not** call `earnTypeService.get` (it needs a different right); it reads the earn type itself through `payHeadRepository.getEarnType(id, conn)` returning `{ id, campus_id, kind, is_active }`.
- Produces:
  - `NATURES = ["FIXED","VARIABLE"]`; `TREATMENT_FLAGS` = array of `{ key, column, label, help }` for `isCodeWage`/`is_code_wage` ("Counts as wages (Code on Wages)"), `inPfWages`, `inEsiWages`, `inPtBase`, `inLwfBase`, `inTdsTaxable`, `inBonusBase`, `inGratuityBase` (labels per spec 3.2).
  - `createPayHeadSchema = z.object({ name, earnTypeId, nature, ...one boolean per flag key })`, `updatePayHeadSchema` adds `isActive`.
  - `payHeadService.{list, get, create, update, listActive(actor), findActive(actor, id)}`; row shape `{ id, campus_id, earn_type_id, earn_type_name, kind, name, nature, <8 flag columns>, is_active }`. `findActive` returns the row or `null` (campus + `is_active`), no permission check.
  - repository: `listRows(campusId)` (joins earn type, bounded), `getRow`, `getRowForUpdate`, `listActive`, `findByName`, `getEarnType`, `countLines(id, conn)` (non-voided `employee_pay_lines`), `insertRow`, `updateRow`.

- [ ] **Step 1: Write the tests.** Service: `authorizationCases` for `HR.PAYHEAD.{VIEW,ADD,EDIT}` campus-wide; the earn type must be active and of the actor's campus (`VALIDATION_ERROR` otherwise); **when the earn type's kind is `DEDUCTION` every treatment flag is stored as 0** even if sent true (assert the values passed to `insertRow`); changing `earnTypeId` to an earn type of a **different kind** while `countLines > 0` is `CONFLICT`, to one of the same kind is allowed; duplicate name is 409; audit in the same transaction with `entityType: "pay_heads"`, old and new values. Validation: every flag defaults false, `nature` enum. Table: shows earn type, nature and one small badge per set treatment. Form: the eight checkboxes are disabled and unchecked when a Deduction earn type is chosen, and submit is disabled offline. Integration: `is_active` round-trips; `countLines` ignores voided lines.
- [ ] **Step 2: Implement** per the interfaces and `master-crud-pattern`. The form's earn type `Select` is fed by the list page via `earnTypeService.listActive(actor)`; `MasterInfoDialog` example: `Basic + DA  (Fixed wages) wages, PF, ESI`, `HRA  (Earnings)`, `Hostel fee  (Deductions)`.
- [ ] **Step 3: Verify** `npm run lint` and `npm run build` (the route tree changed).

---

### Task 5: Wage repository and validation

**Files:**
- Create: `src/features/wage/repositories/wageRepository.js`, `src/features/wage/validations/wage-validation.js`
- Test: `src/features/wage/test/wage-validation.test.js`, `src/features/wage/integration/wage-repository.test.js`

**Interfaces:**
- Produces (validation): `addLineSchema = { payHeadId: positive int, amount: string, effectiveFrom: day }`, `changeLineSchema = { amount, effectiveFrom }`, `endLineSchema = { effectiveTo: day }`; `amount` is trimmed and must satisfy `toCents(...) !== null` ("Enter a monthly amount greater than 0, with up to 2 decimals."); `day` accepts only real `YYYY-MM-DD` dates (same rule as `employee-validation.js`).
- Produces (repository; every function takes an optional last `conn = db`; DATE columns are read as `'YYYY-MM-DD'` text with `DATE_FORMAT`):
  - `getSubject(employeeId): { id, campus_id, employee_no, full_name, status, term_start, term_end, left_on, previous_employee_id, organization_id, department_id } | null` — joins the person name and the newest assignment (open one, else last).
  - `lockTerm(employeeId, conn): { status } | null` — `SELECT ... FOR UPDATE` on the `employees` row.
  - `listLines(employeeId): Line[]` — every line **including voided**, with `headName`, `kind`, `isCodeWage` from the head, ordered by head name, `effective_from`, `id`; bounded (`LIMIT 500`).
  - `getLine(lineId, conn): Line & { employeeId } | null`, `insertLine({ employeeId, payHeadId, amount, effectiveFrom, createdBy }, conn): id`, `setEffectiveTo(lineId, day | null, conn)`, `voidLine(lineId, userId, conn)`.
  - `listLinesOfHead(employeeId, payHeadId, conn): Line[]` — non-voided, newest first (used for overlap and void rules).
  - `countLinesByEmployee(employeeIds: number[]): Map<number, number>` — non-voided lines per employee.

- [ ] **Step 1: Write the tests.** Validation: `"1500.10"` accepted; `"0"`, `"-1"`, `"1.234"`, `"1e3"`, `" "`, `"12345678901"` refused with the message above; `effectiveFrom` `"2026-02-30"` refused. Integration (real MySQL): `insertLine` then `listLines` returns the amount as the exact string; `setEffectiveTo` and `voidLine` change only those columns; `lockTerm` returns `null` for a missing id; `countLinesByEmployee` ignores voided lines; `listLinesOfHead` is newest first.
- [ ] **Step 2: Implement** both files per the interfaces (parameterized SQL only, no business rules).
- [ ] **Step 3: Verify** `npm run lint`.

---

### Task 6: Wage service — read side

**Files:**
- Create: `src/features/wage/services/wageService.js` (read methods and the private access helpers; Task 7 adds the writes to the same object)
- Test: `src/features/wage/test/wage-service-read.test.js`

**Interfaces:**
- Consumes: `employeeService.list(actor, query)` (its result shape); `requireSensitive`, `auditSensitiveRead` from `@/lib/auth/sensitive`; `scopeAllows`, `resolveScope` from `@/lib/auth/scope`; `auditService.recordSafe`; Task 2 rules; Task 5 repository; `payHeadService.listActive(actor)`; `campusToday` from `@/features/employee/rules/termRules`.
- Produces:
  - private `authorizeWage(actor, subject, { write }): Promise<void>` — `requireSensitive(actor, "PAYROLL.VIEW")` and, when `write`, also `requireSensitive(actor, "PAYROLL.EDIT")`; each returned scope must `scopeAllows` `{ organizationId, departmentId }` of the subject, else `auditService.recordSafe({ eventType: "PERMISSION_DENIED", entityType: "employee_pay_lines", entityId, summary: "Denied wage access (outside scope)" })` and `errors.forbidden()`; an employee of another campus is `EMPLOYEE_NOT_FOUND` 404.
  - `wageService.list(actor, query)` -> `{ items: [{ ...employeeRow, lineCount: number | null }], total, page, pageSize, filters, sort, showCounts: boolean }`. Calls `employeeService.list` (so the View right and scope apply and **only people with an ACTIVE term by default**). `lineCount` is `null` and `showCounts` false unless `actor.sensitiveAccess` and the actor holds `PAYROLL.VIEW`; with it, a row outside the `PAYROLL.VIEW` scope also gets `null`.
  - `wageService.get(actor, employeeId)` -> `{ restricted: true }` when the actor lacks the switch or `PAYROLL.VIEW` for the employee (no refusal thrown for the missing switch, same as the Bank section); otherwise `{ restricted: false, employee: { id, employeeNo, fullName, status, termStart, termEnd, leftOn }, readOnly: boolean, canEdit: boolean, today, current, upcoming, history, grossAmount: string, recoveriesAmount: string, wagesShare, heads }` where `heads` = active heads `{ id, name, kind }` for the add dialog and `canEdit` is true when the actor also holds `PAYROLL.EDIT` for this employee. Writes **one `SENSITIVE_READ` audit row in the same transaction**.

- [ ] **Step 1: Write the tests** (mock repositories and `employeeService`; `makeActor({ sensitiveAccess })`): `list` for an actor with the switch and `PAYROLL.VIEW` carries counts; with the switch off every `lineCount` is `null` and `showCounts` is false; an actor whose `PAYROLL.VIEW` scope excludes a row's department gets `null` for that row only. `get`: switch off -> `{ restricted: true }` and `listLines` is **not** called and **no** audit row; role right missing -> restricted; both keys + scope -> data with Gross `"3500.30"` for two current earnings `1500.10` and `2000.20` and recoveries from deductions; exactly one `SENSITIVE_READ` audit with `fields: ["salary"]` and no amount in it (`JSON.stringify` of the audit call contains no digit sequence of the amounts); a `LEFT` term is `readOnly: true` and its open line is in `history`, not `current`; an employee of another campus is 404; a row outside scope is `FORBIDDEN` and one `PERMISSION_DENIED` audit is written; an employee with no lines has Gross `"0.00"` and `wagesShare: null`.
- [ ] **Step 2: Implement** `authorizeWage`, `list` and `get`. Use `fromCents` for the two totals and Task 2 `summarize`/`wagesShare`; the `get` transaction is `withTransaction` so the audit row and the read share a connection.
- [ ] **Step 3: Verify** `npm run lint`.

---

### Task 7: Wage service — write side

**Files:**
- Modify: `src/features/wage/services/wageService.js`
- Test: `src/features/wage/test/wage-service-write.test.js`, `src/features/wage/integration/wage-service.test.js`

**Interfaces:**
- Consumes: Task 5 repository, Task 6 `authorizeWage(actor, subject, { write: true })`, `payHeadService.findActive`, `addDays`/`dayBefore` from `termRules`, `auditService.record` via the usual `audit(actor, conn, entry)` helper (`entityType: "employee_pay_lines"`, `entityId: employeeId`).
- Produces (`addLine` returns `{ id, employeeId }`; the other four line methods return `{ id, employeeId }` of the line they changed, so the action can revalidate the employee's page; `copyFromPreviousTerm` returns `{ copied, skipped, employeeId }`): `wageService.addLine(actor, employeeId, input)`, `changeLine(actor, lineId, input)`, `endLine(actor, lineId, input)`, `voidLine(actor, lineId)`, `copyFromPreviousTerm(actor, employeeId) -> { copied: number, skipped: number }`.

Rules, each one **inside one `withTransaction`, after `lockTerm(employeeId)`** (not ACTIVE or missing -> `CONFLICT` "This employee was changed by someone else. Refresh and try again."; a deadlock or lock timeout is mapped to the same `CONFLICT`). A line of a non-ACTIVE term -> `VALIDATION_ERROR` "Only the current term of an employee can change pay lines." Audit rows carry `{ payHeadId, action, effectiveFrom/effectiveTo }`, never an amount.
- **add:** head active and in the campus (`findActive`); `effectiveFrom >= term_start`; no non-voided line of that head overlaps — a line with `effective_to` NULL or `>= effectiveFrom` is `CONFLICT` "This employee already has a pay line for this head from <date>." Inserts. Audit `ADDED`.
- **change:** the line is the head's **open** (`effective_to` NULL, not voided) line; `effectiveFrom` is **after** that line's start; closes it with `dayBefore(effectiveFrom)` then inserts the new line (same head). Audit `CHANGED`.
- **end:** open line; `effectiveTo >= line.effective_from`. Audit `ENDED`.
- **void:** only the **latest** non-voided line of that head (by `effective_from`, then id); sets `voided_at/by`; if the previous non-voided line of the head has `effective_to === dayBefore(voided.effective_from)`, clears it (`setEffectiveTo(prev, null)`). Audit `VOIDED`.
- **copy:** target term ACTIVE with **no** non-voided lines; the previous term is `previous_employee_id` (none -> `VALIDATION_ERROR` "There is no previous term to copy from."); copies the previous term's non-voided lines that were in force on its last day (`effective_to` NULL or `>= ` its `term_end`/`left_on`) for **active** heads only, with `effective_from = term_start` of the new term and the same amount; `skipped` counts inactive heads. The actor must pass `authorizeWage` for the previous term too. Audit `COPIED` with the counts only.

- [ ] **Step 1: Write the unit tests** (mocked repository, `TX` as the connection): `authorizationCases` for `addLine` with right `PAYROLL.EDIT` (scoped allowed `{ departmentIds: [DEPT] }`, not allowed `{ departmentIds: [99] }`) using an actor that also holds `PAYROLL.VIEW` and `sensitiveAccess: true`; an actor with `PAYROLL.EDIT` but **not** `PAYROLL.VIEW` is refused; switch off is refused with a `PERMISSION_DENIED` audit; every write audit row passes `JSON.stringify(...)` with no amount string in it; `add` overlap with an open line and with an upcoming open line is `CONFLICT`; re-adding after an ended line from a later day succeeds; `effectiveFrom` before the term start is refused; `change` closes the old line with the day before (`2026-02-28` for `2026-03-01`, `2023-12-31` for `2024-01-01`) before inserting; `change` on an Upcoming open line dated after its start works; `change` with `effectiveFrom` equal to the line's start is refused; `end` before the line start is refused; `void` of an older line is refused; `void` reopens the previous line only when it ended exactly the day before; `copy` skips inactive heads and refuses a target that already has lines; a non-ACTIVE term refuses every write.
- [ ] **Step 2: Write the integration test** (real MySQL, two parallel `changeLine` calls on the same head — one fulfils, the other is `CONFLICT`, and `listLinesOfHead` shows exactly one open line).
- [ ] **Step 3: Implement** the five methods in `wageService.js` per the rules above. Amounts stay strings; never log them.
- [ ] **Step 4: Verify** `npm run lint`.

---

### Task 8: Wage actions and the Wages list screen

**Files:**
- Create: `src/features/wage/actions/wage-actions.js`, `src/features/wage/pages/wages-page.js`, `src/features/wage/components/wages-table.jsx`
- Create routes: `src/app/(portal)/(hr)/hr/wages/page.js` (`export { default, metadata } from "@/features/wage/pages/wages-page";`), `.../wages/loading.js` (`MasterListSkeleton`)
- Modify: `src/constants/nav.js` (Employee record group: `{title:"Wages", url:"/hr/wages", icon: Wallet, access:"HR.WAGE.ACCESS"}` after "Change designation"/"Employees")
- Test: `src/features/wage/test/wages-table.test.jsx`

**Interfaces:**
- Consumes: `wageService.list`; `DueListFilters` with `showDue={false}`; `employeeService.dueFilterOptions(actor, "HR.EMPLOYEE.VIEW")`; `Pager`, `FitPageSize`, `BackButton` (pattern of `designation-change-page.js`).
- Produces: server actions `addPayLineAction(employeeId, data)`, `changePayLineAction(lineId, data)`, `endPayLineAction(lineId, data)`, `voidPayLineAction(lineId)`, `copyPayLinesAction(employeeId)` — each `runAction` -> **one** `wageService` call -> `revalidatePath("/hr/wages")` and `revalidatePath(\`/hr/wages/${employeeId}\`)` (for line ids the service result carries `employeeId`, so return `{ id, employeeId }` from the line methods in Task 7). `WagesTable({ items, showCounts, emptyMessage })`.

- [ ] **Step 1: Write the table test:** shows Emp No (never an Emp ID), name, organization, department, designation; the "Pay lines" column exists only when `showCounts` is true and shows the number; with `showCounts` false there is **no** such column header and no cell; each row links to `/hr/wages/<id>`; empty message when no items. No amount appears anywhere.
- [ ] **Step 2: Implement** the actions (no business logic), the page (`requirePagePermission(actor,"HR.WAGE.ACCESS")`, `FORBIDDEN` -> `forbidden()`, header text "Wages — pay lines are sensitive and need the sensitive-data switch"), the table (shadcn `Table`, same shape as `designation-change-table.jsx`), the nav item and routes.
- [ ] **Step 3: Verify** `npm run lint`.

---

### Task 9: Wage detail screen

**Files:**
- Create under `src/features/wage/`: `pages/wage-detail-page.js`, `components/{pay-lines-table,wage-summary,pay-line-history,add-pay-line-dialog,change-pay-line-dialog,end-pay-line-dialog,void-pay-line-dialog,copy-pay-lines-button}.jsx`
- Create routes `src/app/(portal)/(hr)/hr/wages/[employeeId]/{page.js,loading.js}`
- Test: `src/features/wage/test/{wage-summary,pay-lines-table,add-pay-line-dialog,void-pay-line-dialog}.test.jsx`

**Interfaces:**
- Consumes: `wageService.get` result (Task 6), the Task 8 actions, `unwrapAction`, `notifyError`, `toast`, `useOnlineStatus`, shadcn `Dialog`, `AlertDialog`, `Select`, `Input`, `Field`.
- Produces: `WageDetailPage({ params })` (awaits `params`, `employeeId`; `notFound()` on `EMPLOYEE_NOT_FOUND`; `restricted` renders a card "Wage details are restricted. They need the Payroll rights and the sensitive-data switch."). Components: `WageSummary({ grossAmount, recoveriesAmount, wagesShare })`, `PayLinesTable({ title, lines, canEdit, readOnly })` for Earnings and Deductions, an **Upcoming** table, `PayLineHistory({ lines })`, and the four dialogs/button.

- [ ] **Step 1: Write the tests:** summary shows "Gross (per month)" and "Total recoveries (per month)" with rupee formatting from the strings and the advisory text "Wages are 40% of gross; the Code on Wages expects at least 50%" in an amber tone only when `belowHalf`, and nothing when `wagesShare` is `null`; the tables show the head name, amount and `from` date, an Upcoming section only when there are upcoming lines, and **no action buttons when `readOnly` or `canEdit` is false**; the add dialog offers only the heads passed in, refuses submit without a head / amount / date with inline messages, sends `{ payHeadId, amount, effectiveFrom }` as strings/numbers per the schema, shows the server message on failure, and disables submit offline; the void dialog is an `AlertDialog` that stays open and shows the error if the action fails.
- [ ] **Step 2: Implement** the page (header with Emp No and name, `BackButton` to `/hr/wages`, a "read-only: this term has ended" notice when `readOnly`) and the components. Change dialog = new amount + "Takes effect on" (must be after the line's start; show that start date). End dialog = "Ends on". Void dialog copy: "Mark this line as entered by mistake? Its amount stays in the history but no longer counts." Copy button shown only when there are no lines and the term is current; toast `"{copied} pay lines copied, {skipped} skipped (head no longer active)"`. Money is displayed from the string with `Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" })` **formatting only** (no arithmetic).
- [ ] **Step 3: Verify** `npm run lint` and `npm run build`.

---

### Task 10: e2e spec, documentation, final checks

**Files:**
- Create: `e2e/wages.spec.js`, `e2e/pay-masters.spec.js`
- Modify: `Version.MD`, `doc/plan/phase-1-platform-foundation.md`, `doc/plan/open-questions.md`, `doc/plan/design-hr-pay-heads-and-wages.md` (Status line)
- Test: the two e2e specs

- [ ] **Step 1: Write `e2e/pay-masters.spec.js`** (style of `e2e/hr-categories.spec.js`): create an earn type, duplicate refused, edit, a viewer without the right is refused; create a pay head under it, treatment checkboxes disabled for a Deduction earn type.
- [ ] **Step 2: Write `e2e/wages.spec.js`** (style of `e2e/designation-change.spec.js`; seed an employee with a term and one open assignment directly in the throwaway test DB, plus a head): Super Administrator **with the sensitive switch off** opens `/hr/wages` and `/hr/wages/<id>` and sees "restricted" and no "Pay lines" column; with the switch on (set in the test DB for that user) adds a line, sees Gross, changes it to a later date and sees the older amount in history, voids the latest line, and the audit rows (`entity_type = 'employee_pay_lines'`) contain no amount. `NOMENU` user is refused.
- [ ] **Step 3: Docs.** `Version.MD` Unreleased entry (feature, rights, migration `0072` **not applied**, tests written **not run** with the exact commands: `npm test`, `npm run test:integration`, `npm run test:e2e -- pay-masters wages`); tick the checklist in `phase-1-platform-foundation.md`; add the assumptions of design section 7 to `open-questions.md` (Q2 payroll scope stays open); set the design doc Status to "approved 2026-11-24, plan written".
- [ ] **Step 4: Final verification** `npm run lint` and `NODE_ENV=production npm run build` (this shell's `NODE_ENV=development` breaks `next build`). Report: files added, the tests written and the command for each, that `0072` is unapplied, and the unapplied-seed note (`npm run db:seed` after `db:migrate` for new campuses).

---

## Self-Review

- **Spec coverage:** earn types 3.1 (T3), pay heads and treatment flags 3.2 (T4), pay lines/dates/void/closed terms 3.3 (T2, T5, T7), wages screens and 50% advisory and copy 3.4 (T8, T9), rights and sensitive keys and scope 3.5 (T1, T6, T7), audit 3.6 (T6, T7), seed (T1), Settings prefixes (T1), docs and Q2 note (T10). Legacy import and statutory engine are explicitly out.
- **Type consistency:** `Line` shape is defined in T2 and used by T5 (`listLines`), T6 and T9; `authorizeWage` defined in T6 and used in T7; action names in T8 match T9; line methods return `{ id, employeeId }` (T7, used by T8).
- **Proportion:** steps carry signatures, rules and test assertions; no bodies.
