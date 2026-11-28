# Old leave (opening balances) — bulk screen and Excel import Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** HR enters the leave balances people have on 31 Dec 2026 for a whole department (with child departments) in one grid, or uploads them from an Excel template; each one becomes the existing append-only OPENING ledger row.

**Architecture:** A pure rules module decides, for the screen and for Excel alike, which rows are valid, skipped or in error. A new bulk service reads the sheet data and calls one new ledger method (`leaveLedgerService.openingBalances`, one transaction per employee) so the ledger keeps a single writer. Excel read/write lives in one server-only library file. The import preview is **stateless**: the browser sends the checked rows back on Confirm and the server validates every row again. No migration.

**Tech Stack:** Next.js 16 (JavaScript), MySQL 8 via `mysql2/promise`, zod, React 19 + shadcn/ui, vitest, **`exceljs` (new, approved 2026-11-25)**.

**Spec:** [`design-hrm-leave-opening-balances-bulk.md`](./design-hrm-leave-opening-balances-bulk.md) (owner answers O1-O4 folded in). Builds on `design-hrm-leave-credits-and-balances.md`.

## Global Constraints

- CLAUDE.md rules 1-17; Server Action / route handler -> service -> repository; JavaScript only, no classes; shadcn only (`Field`, `FieldLabel`, `FieldError`, `Table`, `Input`, `Button`, `Dialog`, `Switch`, `Select`), light/dark, mobile width; navigation only in `src/constants/nav.js`.
- **Only new dependency: `exceljs`** (approved). Nothing else is installed.
- **No migration.** The ledger table and its unique key (`employment_id, leave_type_id, entry_kind, credit_key`, credit key `"OPENING"`) already exist.
- Employees by **Emp No only**; the internal Emp ID is never selected, shown or accepted.
- Days are decimal **text** with at most one decimal (`DAYS_TEXT` in `leave-ledger-validation.js`), turned into tenths with `daysToTenths`; no float is ever stored or summed. Money-like rule: a spreadsheet number is converted with `String(value)`, then validated.
- Right: existing **`HR.LEAVE.ADJUST` campus-wide** for the page, the template, the preview and every save; no new right. A holder without it gets the 403 page / `FORBIDDEN`.
- Date of the balance must be **before `hr.leave_accrual_start_date`** (2027-01-01); default **2026-12-31** (the day before the accrual start, computed from the setting).
- One OPENING row per employment and leave type (the unique key). An existing one is **skipped** ("already recorded"), never overwritten.
- Lists bounded: 25 employees a page (max 100), file at most **2 MB and 5,000 data rows**, run over at most 10,000 employments.
- Audit: one `LEAVE_BALANCE_ADJUSTED` row per ledger row (as `writeManual` does) **plus one summary audit event** per bulk save / import confirm (counts and source `SCREEN` or `EXCEL`, no names, no days values).
- **Tests are written, never run** (CLAUDE.md): every test step says "write"; the commands are reported at the end. No browser / Playwright. `npm install exceljs` changes `package.json` and the lock file and is the one command that runs here.
- Final gates: `npm run lint`, `NODE_ENV=production npm run build`, `Version.MD` entry (under `## [Unreleased]`, Keep a Changelog), phase checklist line.

## Review Focus

- A spreadsheet **formula cell** or a cell starting with `=` / `+` / `-` / `@` in the Name column: the file is never allowed to run or echo a formula (template writes such text as plain text; import reports a formula cell as a problem). Pinned in Task 1.
- **Duplicate Emp No in one file**, an Emp No typed as a number or as text with spaces, and an Emp No that does not exist: each is one problem row; the other rows still save. Pinned in Task 2.
- **Days:** `2.55`, `-1`, `0`, blank, `1e3`, `"5 days"`, a number cell `0.1+0.2` style: blank and 0 are "nothing to save"; the rest are a problem row, never a rounded value. Pinned in Task 2.
- **A second save of the same screen** (double click, two HR users): the second writes nothing and reports "already recorded"; no duplicate row, no error page. Pinned in Task 3.
- **One employee fails** (for example no leave cycle contains the date): the other employees of the same save still commit and the failure is listed. Pinned in Tasks 3 and 4.
- **Date of the balance on or after the accrual start**: refused before anything is written, for the screen and the file. Pinned in Tasks 2 and 3.
- A **tampered Confirm** (rows sent back with a different employment id, a leave type the category does not allow, or a date after the accrual start): re-validated and refused row by row. Pinned in Task 4.

---

### Task 1: Dependency and the Excel library

**Files:**
- Modify: `package.json`, `package-lock.json` (by `npm install exceljs`), `next.config.mjs` (add `"exceljs"` to `serverExternalPackages`)
- Create: `src/features/leave-balance/lib/opening-sheet.js`
- Test: `src/features/leave-balance/test/opening-sheet.test.js`

**Interfaces:**
- Produces (all server-only, async because `exceljs` is):
  - `buildTemplate({ asOn: string, columns: Array<{ code: string, name: string }>, rows: Array<{ empNo: number, fullName: string, category: string, department: string, existing: Record<string, string> }> }): Promise<Buffer>` — sheet "Opening balances": `A1` label `Date of the balance (YYYY-MM-DD)`, `B1` = `asOn` as text; row 3 header `Emp No | Name | Category | Department | <code>...` (each code header carries the type's full name as a cell note); data from row 4; a cell in `existing` is filled with its days text and its column cell for that row is grey and marked "already recorded" in a note; sheet "How to fill" with the rules in plain words. Every text value is written as a plain **string cell** (never a formula), so a name that starts with `=`, `+`, `-` or `@` is shown as typed and never runs; the text itself is not altered.
  - `parseSheet(buffer: Buffer, options?: { knownCodes?: string[] }): Promise<{ asOn: string | null, columns: string[], rows: Array<{ rowNo: number, empNo: string, cells: Record<string, string> }>, problems: Array<{ rowNo: number, message: string }> }>` — refuses a buffer over 2 MB or not a real `.xlsx` (checked by content: ZIP header and the `[Content_Types].xml` entry, not the name) or over 5,000 data rows with an `errors.validation`; reads the first sheet; the header row is the first row whose column A reads `Emp No` (missing = `errors.validation("The Emp No column was not found.")`); `asOn` from `B1` (a date cell or `YYYY-MM-DD` text, else `null`); every cell value read as text (numbers through `String(value)`, rich text flattened, a date cell in a days column is a problem); a **formula cell** is a problem `"Type a number, not a formula."` and is not added to `cells`; blank cells are left out; with `options.knownCodes` given, a header that is not one of them is listed once as a problem on its row and its cells are ignored (the sheet library does not know the leave types itself).
  - `buildErrorFile(problems: Array<{ rowNo: number, empNo: string, leaveTypeCode: string | null, message: string }>): Promise<Buffer>` — one sheet, columns `Row | Emp No | Leave type | Problem`.

- [ ] **Step 1: Install.** Run `npm install exceljs`; confirm `package.json` lists it under `dependencies`.
- [ ] **Step 2: Write the tests (not run)** in `opening-sheet.test.js` (node environment; build a workbook in memory with `exceljs`, or use `buildTemplate`'s output): round trip (`buildTemplate` then `parseSheet` returns the same `empNo` / `asOn` / `columns`, no cells for a blank template); a number cell `2.5` and a text cell `"3"` both read as `"2.5"` / `"3"`; a formula cell becomes the problem above; a Name starting with `=cmd` is stored as a string (re-read value `=cmd`, cell type string, no `formula`); a file with no `Emp No` header throws validation; a 2 MB + 1 byte buffer and a non-xlsx buffer (a text file renamed) throw validation; 5,001 data rows throw; an unknown column `XYZ` is reported once; `buildErrorFile` re-reads as a sheet with the header and one row per problem.
- [ ] **Step 3: Implement** `opening-sheet.js` with `exceljs` (`Workbook`, `xlsx.load`, `xlsx.writeBuffer`); the limits are named constants (`MAX_BYTES = 2 * 1024 * 1024`, `MAX_ROWS = 5000`); `import "server-only"`.
- [ ] **Step 4: Add `"exceljs"` to `serverExternalPackages`** in `next.config.mjs`.
- [ ] **Step 5: Verify** `npm run lint`. Report the test command: `npx vitest run src/features/leave-balance/test/opening-sheet.test.js`.

---

### Task 2: The rules (same for the screen and the file)

**Files:**
- Create: `src/features/leave-balance/rules/opening-rows.js` (pure: no imports from the database or `server-only`)
- Test: `src/features/leave-balance/test/opening-rows.test.js`

**Interfaces:**
- Consumes: `daysToTenths`, `openingBalanceSchema` (its `shape.days`) from `leave-ledger-validation.js` for the days check.
- Produces: `planOpeningRows({ asOn, accrualStartDate, entries, employees, allowed, limits, existing }): { valid, skipped, problems }`.
  - `entries: Array<{ rowNo: number, empNo: string, leaveTypeId: number, leaveTypeCode: string, days: string }>`
  - `employees: Map<number /*empNo*/, { employmentId: number, categoryId: number }>`
  - `allowed: Map<number /*categoryId*/, Set<number /*leaveTypeId*/>>`
  - `limits: Map<string /*"categoryId:leaveTypeId"*/, number | null /*max balance in tenths*/>`
  - `existing: Set<string /*"employmentId:leaveTypeId"*/>`
  - `valid: Array<{ rowNo, empNo: number, employmentId: number, leaveTypeId: number, days: string, warning: string | null }>` (days normalised with one decimal, e.g. `"5.0"`; `warning` = `"Above the maximum of 24.0 days."` when over `limits`, never a refusal)
  - `skipped: Array<{ rowNo, empNo: number, leaveTypeId: number, reason: "ALREADY_RECORDED" }>`
  - `problems: Array<{ rowNo, empNo: string, leaveTypeCode: string, code: "BAD_DATE" | "UNKNOWN_EMP_NO" | "TYPE_NOT_ALLOWED" | "BAD_DAYS" | "DUPLICATE", message: string }>`
- Also produces: `defaultAsOn(accrualStartDate: string): string` (the day before) and `checkAsOn(asOn, accrualStartDate): string | null` (a message, or `null` when fine).

- [ ] **Step 1: Write the tests (not run)** (each with exact values): `defaultAsOn("2027-01-01") === "2026-12-31"`; `checkAsOn("2027-01-01", "2027-01-01")` and a not-a-date text return messages, `"2026-12-31"` returns `null`; a blank or `"0"` / `"0.0"` days is ignored (in none of the three lists); `"2.55"`, `"-1"`, `"1e3"`, `"5 days"` are `BAD_DAYS`; `" 4516 "` matches Emp No 4516 (trimmed), `"abc"` and an unknown number are `UNKNOWN_EMP_NO`; a type the category does not allow is `TYPE_NOT_ALLOWED`; the second row of the same `empNo` + type in one call is `DUPLICATE` (the first stays valid); a key in `existing` is `skipped` `ALREADY_RECORDED`; over the limit gives `valid` with the warning; with a bad `asOn` every entry is `BAD_DATE` and `valid` is empty.
- [ ] **Step 2: Implement** the functions above; keep each message one short plain sentence a clerk can act on (for example `Emp No 9999 was not found.`).
- [ ] **Step 3: Verify** `npm run lint`. Report: `npx vitest run src/features/leave-balance/test/opening-rows.test.js`.

---

### Task 3: Data access and the ledger method

**Files:**
- Modify: `src/features/leave-balance/repositories/leaveCreditRepository.js` (`filterSql`, `listEmploymentsForRun`)
- Modify: `src/features/leave-balance/repositories/leaveLedgerRepository.js` (new `listOpeningKeys`)
- Modify: `src/features/leave-balance/services/leaveLedgerService.js` (shared insert, new `openingBalances`)
- Test: `src/features/leave-balance/integration/leave-ledger-service.test.js`, `src/features/leave-balance/integration/leave-ledger-repository.test.js`

**Interfaces:**
- `leaveCreditRepository.listEmploymentsForRun` filters gain `departmentIds?: number[]` (`a.department_id IN (...)`, at most 500 ids, ignored when `departmentId` is given) and each returned row gains `categoryId: number` (`e.employment_category_id`) and `departmentName`/`categoryName` are NOT added here (the bulk service resolves names). Existing callers and tests keep working (additive).
- `leaveLedgerRepository.listOpeningKeys(employmentIds: number[], conn?): Promise<Map<string, string>>` — key `"employmentId:leaveTypeId"` -> days text with one decimal, for rows with `entry_kind = 'OPENING'` and `credit_key = 'OPENING'`; empty input returns an empty map; at most 10,000 ids.
- `leaveLedgerService.openingBalances(actor, employmentId, { asOn, note, entries }): Promise<{ saved: number, skipped: Array<{ leaveTypeId: number, reason: "ALREADY_RECORDED" }> }>` with `entries: Array<{ leaveTypeId: number, days: string }>`. Needs campus-wide `HR.LEAVE.ADJUST`; validates `note` (the same 3-200 characters rule), `asOn` (real date, before `policy.accrualStartDate`, else `errors.validation("The date of the balance must be before <accrualStartDate>.")`) and each `days` (`openingBalanceSchema.shape.days`); **one transaction for the employee** (employment locked, ledger read once); a type that already has an OPENING row is skipped; every written row goes through the same insert and audit as `writeManual` (extract that body into a shared function; `openingBalance` and `adjust` keep their exact behaviour and messages); a duplicate-key race maps to the skipped entry, never an error.

- [ ] **Step 1: Write the integration tests (not run)**: `listEmploymentsForRun` with `departmentIds` returns only those departments and carries `categoryId`; `listOpeningKeys` returns the saved days text; `openingBalances` writes one OPENING row per entry with `credit_key = 'OPENING'`, a `LEAVE_BALANCE_ADJUSTED` audit row each, and the ledger sum equals the entered days; calling it twice with the same entries saves 0 the second time and lists both as `ALREADY_RECORDED` (no duplicate row, no thrown error); an `asOn` equal to the accrual start date throws validation and writes nothing; a day count of `"2.55"` throws validation; a user without campus-wide ADJUST gets `FORBIDDEN`; an entry for a leave type of another campus rolls back the whole employee (nothing written for that employment).
- [ ] **Step 2: Implement** the repository changes and `openingBalances`; reuse `lockedEmployment`, `cycleStartFor`, `creditRepository.loadRules` and `audit`.
- [ ] **Step 3: Verify** `npm run lint`. Report the integration command from `package.json` for the two files.

---

### Task 4: The bulk service

**Files:**
- Create: `src/features/leave-balance/services/leaveOpeningBulkService.js`
- Test: `src/features/leave-balance/test/leave-opening-bulk-service.test.js` (unit, repositories mocked), `src/features/leave-balance/integration/leave-opening-bulk-service.test.js`

**Interfaces:**
- Consumes: Task 2 `planOpeningRows`, `defaultAsOn`, `checkAsOn`; Task 3 `listEmploymentsForRun` (`departmentIds`, `categoryId`), `listOpeningKeys`, `leaveLedgerService.openingBalances`; `creditRepository.loadRules(campusId)` (leave types, entitlements); `leaveCreditPolicyService.getPolicy()` (`accrualStartDate`); the department tree from `teamAttendanceRepository.listScopedDepartments(campusId, scope)` and `arrange` / `subtreeIds` from `src/features/attendance/services/teamAttendanceCore.js` (both are already exported; do not copy them).
- Produces (every method first calls the private `requireCampusWide(actor)` = `requireScope(actor, "HR.LEAVE.ADJUST")` with `scope.all`, else `errors.forbidden()`):
  - `listSheet(actor, { organizationId?, departmentId?, includeChildren = true, q = "", page = 1, pageSize = 25 }): Promise<{ asOn: string, note: string, accrualStartDate: string, organizations: Array<{ id, name }>, departments: Array<{ id, name, organizationId, depth }>, columns: Array<{ leaveTypeId, code, name }>, rows: Array<{ employmentId, empNo, fullName, categoryName, departmentName, cells: Record<leaveTypeId, { allowed: boolean, existing: string | null }> }>, total, page, pageSize }>` — `columns` = active leave types that at least one **listed** employee's category allows; **allowed** = an entitlement row exists for the employee's current category, the type is active and its credit mode is not `PER_OCCASION` (rows with `NONE` are included: post-retirement annual leave needs an opening balance); a bad department / organization is `errors.notFound`; `note` default `"Opening balance from old system"`; an organization or department is required before any employee is listed (the empty state says "Choose a department").
  - `saveBulk(actor, { asOn, note, rows: Array<{ employmentId: number, entries: Array<{ leaveTypeId: number, days: string }> }> }): Promise<SaveResult>` where `SaveResult = { saved: number, skipped: number, failed: number, failures: Array<{ empNo: number, message: string }> }` — builds `entries` for `planOpeningRows` from the posted rows after re-reading employees / categories / existing keys on the server (the posted `employmentId` is only a key; its category comes from the database), then calls `leaveLedgerService.openingBalances` once per employee, catching one employee's error into `failures`; writes one summary audit event `LEAVE_BALANCE_ADJUSTED` (`entityType: "leave_balance_entries"`, summary `Opening balances saved (SCREEN): N rows for M employees`, counts only).
  - `templateFor(actor, { organizationId?, departmentId, includeChildren }): Promise<{ fileName: string, buffer: Buffer }>` — rows = the same employees as `listSheet` (all of them, no paging, at most 5,000), `existing` filled from `listOpeningKeys`; file name `opening-balances-<department code or id>-<asOn>.xlsx` with only `[A-Za-z0-9._-]`.
  - `previewImport(actor, buffer: Buffer): Promise<{ asOn: string | null, valid: Array<{ rowNo, empNo, employmentId, leaveTypeId, leaveTypeCode, days, warning }>, skipped: Array<{ rowNo, empNo, leaveTypeCode, reason }>, problems: Array<{ rowNo, empNo, leaveTypeCode, message }>, counts: { valid, skipped, problems, employees } }>` — parses with `parseSheet`, maps each type code to a leave type of the campus (unknown code = a problem on that header, already reported by the sheet library), uses every employment of the campus not ended before the accrual start (limit 10,000) as the Emp No universe, runs `planOpeningRows`; **writes nothing**.
  - `confirmImport(actor, { asOn, note, rows }): Promise<SaveResult>` — the same server-side re-validation and saving as `saveBulk` with source `EXCEL` in the summary audit; `rows` is the `valid` list from the preview (the server ignores everything in it except `employmentId`, `leaveTypeId`, `days`).
  - `errorFile(actor, problems): Promise<Buffer>` — `buildErrorFile` after `requireCampusWide`.

- [ ] **Step 1: Write unit tests (not run)** with the repositories and `leaveLedgerService` mocked: a non-campus-wide actor gets `FORBIDDEN` from every method; `listSheet` lists only departments of the chosen subtree when `includeChildren` is true and only the chosen department when false; a column appears only when a listed employee's category allows it and the type is not `PER_OCCASION`; existing opening balances come back in `cells[...].existing`; `saveBulk` ignores an `entries` item the category does not allow (reported as a failure line, not written), calls `openingBalances` once per employee with only valid entries, counts skipped `ALREADY_RECORDED`, and keeps going when one employee throws (`failures` has the Emp No and a message, the others saved); `previewImport` on a parsed fixture returns the lists and calls no write method; `confirmImport` with a row whose `leaveTypeId` the category does not allow, or an `asOn` of `2027-01-01`, saves nothing for that row.
- [ ] **Step 2: Write the integration test (not run)**: choose a department with a child department in `chams_test`, `saveBulk` for two employees, ledger sums equal the entries, a second `saveBulk` saves 0 and skips all; `templateFor` then `previewImport` on its own output (with two cells filled by the test) gives `valid: 2`; one employee made to fail (a leave type of another campus) does not stop the other.
- [ ] **Step 3: Implement** the service (layering: no SQL here; the department list and employees come from the repositories named above).
- [ ] **Step 4: Verify** `npm run lint`. Report the unit and integration commands.

---

### Task 5: Server Actions and route handlers

**Files:**
- Create: `src/features/leave-balance/actions/leave-opening-actions.js`
- Create: `src/app/api/leave/opening/template/route.js` (GET), `src/app/api/leave/opening/preview/route.js` (POST, multipart), `src/app/api/leave/opening/errors/route.js` (POST, JSON)
- Test: `src/features/leave-balance/test/leave-opening-actions.test.js`

**Interfaces:**
- Consumes: Task 4 service methods; `runAction` from `@/lib/auth/run-action`; `withApi` from `@/lib/api/handler`; `requireUserOrThrow` from `@/lib/auth`.
- Produces: `saveOpeningBalancesAction(data)` and `confirmOpeningImportAction(data)` (`runAction`; each returns the `SaveResult` and calls `revalidatePath("/hr/leave/balances", "layout")` and `revalidatePath("/hr/leave/opening")`); `GET /api/leave/opening/template?organizationId=&departmentId=&includeChildren=1` returns the `.xlsx` (`Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`, `Content-Disposition: attachment; filename="<fileName>"`, `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`); `POST /api/leave/opening/preview` (multipart field `file`) returns `{ success: true, data: <previewImport result> }`, refusing with 413 when `Content-Length` or `file.size` exceeds 2 MB **before** parsing; `POST /api/leave/opening/errors` (JSON `{ problems }`, at most 5,000) returns the error `.xlsx` as an attachment. Every handler uses `withApi` (same-origin check on POST) and authenticates with `requireUserOrThrow`; authorization is the service's.

- [ ] **Step 1: Write the test (not run)** for the actions only (service mocked): each calls the service with the actor and `revalidatePath` for both paths; a thrown service error comes back through `runAction` in its standard shape.
- [ ] **Step 2: Implement** the actions and the three handlers (no business logic in them).
- [ ] **Step 3: Verify** `npm run lint`. Report `npx vitest run src/features/leave-balance/test/leave-opening-actions.test.js`.

---

### Task 6: The screen

**Files:**
- Create: `src/features/leave-balance/pages/leave-opening-page.js`, `src/app/(portal)/(hr)/hr/leave/opening/page.js` (re-export like `balances/page.js`), `loading.js` beside it
- Create: `src/features/leave-balance/components/opening-balances-grid.jsx`, `opening-filters.jsx`, `opening-import-dialog.jsx`
- Modify: `src/constants/nav.js` (Leave group: `{title: "Opening balances", url: "/hr/leave/opening", icon: <a lucide icon already imported or `FileSpreadsheet`>, access: "HR.LEAVE.ADJUST"}` after "Awaiting HR")
- Test: `src/features/leave-balance/test/opening-balances-grid.test.jsx`, `src/features/leave-balance/test/opening-import-dialog.test.jsx`, `src/constants/test/hr-leave-menu.test.js`

**Interfaces:**
- Consumes: `leaveOpeningBulkService.listSheet`; the actions and routes of Task 5.
- The page: server component; `requireUser()` then `requirePagePermission(actor, "HR.LEAVE.ADJUST")`; a service `FORBIDDEN` -> `forbidden()`; filters in the URL (`organizationId`, `departmentId`, `includeChildren` default on, `q`, `page`, `size`); header "Opening balances (old leave)" with one sentence of help and a `BackButton` to `/hr`.
- The filters (client): organization `Select`, department `Select` (indented by depth, as the attendance report does), **Include child departments** `Switch`, search by Emp No or name; applying puts them in the URL (the server runs the query).
- The grid (client): a top bar with **Date of the balance** (date input, default from the server, `max` = the day before the accrual start) and **Reason** (default text, editable), then a table with sticky first columns (Emp No, Name, Category) and one column per leave type; each cell is a numeric `Input` (`inputMode="decimal"`, one decimal, `aria-label` "Anil K, CL days"); a cell with `existing` shows the value read-only with a lock icon and the text "Recorded"; a cell with `allowed: false` shows "-" and cannot be edited; a live **"N unsaved"** counter and a **Save** button (disabled when 0 unsaved or the date is bad) that calls `saveOpeningBalancesAction` with the filled cells of the page, then shows the result (`saved`, `skipped`, `failed` with the failure lines) in an `Alert` and refreshes; a warning (not a block) before leaving the page with unsaved entries; on a narrow screen the rows become cards.
- The import dialog (client): buttons **Download template** (a link to the template route for the current filters; disabled until a department is chosen) and **Import from Excel**; steps: choose `.xlsx` (client check of the extension and 2 MB), upload to the preview route, show counts and two tables (rows that will be saved with warnings; problems with row numbers), **Confirm** (saves the `valid` rows with `confirmImportAction`) and **Download problem file** (posts the problems to the errors route and downloads the result); after Confirm show the same result `Alert`.

- [ ] **Step 1: Write the tests (not run)**: grid — a locked cell is not editable and shows the recorded value; typing in two cells shows "2 unsaved" and Save posts exactly those two (action mocked); a bad date disables Save; a result with failures lists the Emp No and message; import dialog — Download template is disabled with no department; after a mocked preview the counts and problem rows are shown and Confirm sends only the `valid` rows; `hr-leave-menu.test.js` expects the new item `["Opening balances", "/hr/leave/opening", "HR.LEAVE.ADJUST"]` after "Awaiting HR".
- [ ] **Step 2: Implement** the page, components and nav entry (shadcn parts only; `Field` / `FieldLabel` / `FieldError` for the two top fields; no hard-coded colours).
- [ ] **Step 3: Verify** `npm run lint`. Report `npx vitest run src/features/leave-balance/test src/constants/test/hr-leave-menu.test.js`.

---

### Task 7: End-to-end, documents, gates

**Files:**
- Create: `e2e/leave-opening.spec.js`
- Modify: `doc/plan/design-hrm-leave-opening-balances-bulk.md` (status line), `doc/plan/phase-1-platform-foundation.md`, `Version.MD`, `doc/plan/runbook` is not needed

- [ ] **Step 1: Write the e2e spec (not run)** in the style of `e2e/leave-credits.spec.js`: sign in as the admin, open Opening balances, choose a department with child departments, fill two cells, Save, see "saved"; download the template and upload it through the import dialog, see the preview and Confirm.
- [ ] **Step 2: Docs.** Add one line under the leave items of `phase-1-platform-foundation.md` (`[x]` when Tasks 1-6 are done; "no migration; tests written, not run"); add a `Version.MD` entry under `## [Unreleased]` in plain words: the new page **HRM -> Leave -> Opening balances**, choose organization / department / child departments, type each employee's old leave, bulk save, Excel template download and import with a preview, rows already recorded are locked and corrected with an adjustment, date before 1 Jan 2027, needs the campus-wide Adjust right, tests written not run. Mention `exceljs` was added.
- [ ] **Step 3: Gates.** Run `npm run lint` and `NODE_ENV=production npm run build`; both must pass. Final report: files changed, **no migration**, `exceljs` added, tests written and **not run** with the unit, integration and e2e commands.
