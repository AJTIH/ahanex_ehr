# Design — Old leave (opening balances): bulk entry screen and Excel import

Status: **design, owner answers of 2026-11-25 folded in (O1-O4 accepted); plan: `plan-hrm-leave-opening-balances-bulk.md`.** Nothing is built until the plan is approved. The npm package `exceljs` is approved.
Replaces slice **LR6 "Legacy opening balances"** of `design-hrm-leave-requests-and-approval.md` as the way old leave gets in (an automatic load
from the old database stays possible later, but is not needed for this).
Builds on: leave credits and balances (`design-hrm-leave-credits-and-balances.md`, ledger `leave_balance_entries`, `leaveLedgerService.openingBalance`),
the Balances screens, departments with child departments (`departments.parent_department_id`), Emp No as the only employee key.
Integliqo (the system used today) is a **reference only**: HR reads each person's balance there and types or pastes it here.

## Intent and why

New leave credits start on **1 January 2027**. People already have leave they earned before that day (for example Anil has 5 casual leaves and 9 annual
leaves left on 31 December 2026). Those "old leave" balances must be in the new system **before** staff can apply for leave, or the system would think
everyone has zero. HR needs a quick way to enter them for a whole department at a time, and a way to bring them in from a spreadsheet.

## What the screen does (simple example)

HR Manager opens **HRM -> Leave -> Opening balances**. She chooses organization **Hospital**, department **Nursing**, and ticks **Include child
departments** (so ICU and Ward 2 come too). A table appears: one row per employee (Emp No, name, category), one column per leave type that employee's
category allows (CL, AL, SL ...). She types Anil's CL = 5 and AL = 9, Meera's CL = 3, and presses **Save**. The system says "3 balances saved for 2
employees". Anil's cells now show a lock: his opening balance is recorded. If a number was wrong, she corrects it with an **Adjustment** (the existing
dialog), never by overwriting.

## Goals

1. **Opening balances screen** (`/hr/leave/opening`): choose organization, department and "Include child departments"; search by Emp No or name; a
   page of employees (25 a page) with one **days** input per allowed leave type; a **date of the balance** at the top (default **31 Dec 2026**, the
   day before credits start) and a **reason** (default "Opening balance from old system", editable); **Save** (bulk) saves every filled cell on the page.
2. **Excel template download:** for the chosen department (and children) a ready `.xlsx` with one row per employee (Emp No, name, category, department),
   one column per leave type, the date of the balance in a cell, and a short "How to fill" sheet. Blank cell = nothing to save for that type.
3. **Excel import:** upload the filled file -> the system reads it on the server -> shows a **preview** (rows that will be saved, rows with problems and
   why, with the row number) -> HR presses **Confirm** -> valid rows are saved, problem rows are listed and can be downloaded as a file to fix and
   upload again. Nothing is saved before Confirm.
4. Every saved row is the existing **OPENING** ledger row (append-only, audited); the same rules as the single-person opening dialog.

## Non-goals / anti-goals

- **Not in this design:** leave already **used** or the old ledger history (only the balance on the date); editing or deleting an opening row
  (corrections stay adjustments); bulk adjustments; carry-forward; leave types with no balance (per-occasion, such as maternity); importing leave
  requests; an automatic load from the old database.
- **Anti-goals:** an opening row updated in place; a number kept in a spreadsheet cell as a float (days are read as text, one decimal at most); a
  formula run from an uploaded file; the uploaded file kept on the server (it is read in memory and thrown away, as the profile imports do); the Emp ID
  shown anywhere (Emp No only); a save for an employee outside the actor's scope; an unbounded list or file.

## Constraints

CLAUDE.md rules 1-17. Layering Server Action / route handler -> service -> repository. One `withTransaction()` **per employee** (the employment row
locked, all that employee's rows written, one audit row per ledger row, as `leaveLedgerService.writeManual` does today) plus **one summary audit
event** per bulk save / import (counts and source SCREEN or EXCEL, no names). Days as decimal text with at most one decimal (`daysToTenths`).
Rights: the existing **`HR.LEAVE.ADJUST`**, **campus-wide only** (the same as the single opening dialog); no new right. Navigation only in
`src/constants/nav.js`. shadcn only (`Field`, `Table`, `Input`, `Button`, `Dialog`, `Switch`), light/dark, mobile width. Lists bounded: 25 per page,
file at most **2 MB and 5,000 rows**. No new migration is needed (the ledger and its unique key already exist). Tests are written, **not run**.

## Rules (same for the screen and for Excel)

1. The employee is an **active employment of the campus** and the actor's scope covers them (campus-wide is required to save).
2. The leave type is **active** and the employee's **current category has an entitlement row** for it, with a credit mode that keeps a balance
   (monthly, on completion, yearly, or "allowed, no quota"). A per-occasion type (maternity) is not a column.
3. **Days:** more than 0, at most one decimal, up to 999.9 (the existing rule). A blank or 0 means "nothing to save".
4. **Date of the balance:** a real date **before the leave accrual start date** (`hr.leave_accrual_start_date`, 2027-01-01); it cannot be on or after it
   (it would clash with credits). The same date applies to the whole save / file.
5. **One opening balance per employee and leave type** (the database's unique key). A cell that already has one is **locked** on the screen and
   **skipped with the reason "already recorded"** in a file. A balance above the type's maximum (for example AL above 24) is **saved with a warning**
   (carry-forward from before can be higher), not refused.
6. A reason of at least 3 characters is stored on every row.

## Excel details

- **Library:** `exceljs` (reads and writes `.xlsx`; the architecture doc already names ExcelJS as the Excel tool). **Needs your approval (O1).**
  Fallback without a new package: a **CSV** template and import (opens in Excel).
- **Template:** sheet "Opening balances" (header row: Emp No, Name, Category, Department, then one column per leave type code with its name in a
  note; row 2 onward = employees), sheet "How to fill" (the six rules above in plain words), a cell with the date of the balance. Names starting with
  `=`, `+`, `-` or `@` are written as text so a spreadsheet never runs them. Only the employees of the chosen department (and children) in the actor's
  scope are listed.
- **Import:** only `.xlsx` (checked by file content, not by the name); size and row limits above; read in memory, never stored; the first sheet; the
  header row decides the columns (an unknown column is reported, a missing Emp No column stops the import); the Emp No is read as text and matched
  against employees in scope; formulas are not evaluated (a formula cell is reported "type a number, not a formula"). Preview lists each problem with its
  row number: unknown Emp No, outside your scope, leave type not allowed for the category, bad number, already recorded, duplicate Emp No in the file.
- **Confirm** saves the valid rows employee by employee; one failing employee does not stop the others; the result page shows saved / skipped / failed
  counts and a **downloadable error file** (same layout, plus a "Problem" column) that can be fixed and uploaded again.

## Design (where things live)

- `src/features/leave-balance/services/leaveOpeningBulkService.js` (new, one owner of the bulk flow): `listSheet(actor, query)` (employees + their
  allowed types + existing opening rows, bounded), `saveBulk(actor, { asOn, note, rows })`, `previewImport(actor, fileBuffer, { departmentId, includeChildren })`,
  `confirmImport(actor, previewToken)`. It writes only through **`leaveLedgerService.openingBalances(actor, employmentId, entries)`** (new method next
  to `openingBalance`: one transaction per employee, many rows), so the ledger keeps a single writer.
- `src/features/leave-balance/lib/opening-sheet.js` (server only): build the template, parse the upload, build the error file.
- Screens/actions: `src/features/leave-balance/pages/leave-opening-page.js`, components `opening-balances-grid.jsx`, `opening-import-dialog.jsx`;
  route handlers `GET /hr/leave/opening/template` and `GET .../errors/[token]` (permission checked on the server, `Content-Disposition` download);
  Server Actions for save, preview and confirm. The preview is kept server-side for 15 minutes under an unguessable token tied to the user (in memory
  or a short-lived row; builder's choice, no file kept).
- Department tree: reuse the existing child-department walk (depth-first, parents before children) used by the attendance report.

## Approaches (chosen with you in this message, to be confirmed)

- **A (recommended): one screen with the grid, plus the Excel template / import on the same page.** HR sees everything in one place; the rules are the
  same for both ways.
- B: Excel only. Simple, but HR cannot fix three numbers without a file.
- C: automatic load from the old database. Not needed now and needs the old database to be connected and mapped (see the legacy import runbooks).

## Tests and gates

Written, **not run** until you approve. Unit: days parsing (text, one decimal, no float), date before accrual start, sheet parsing (blank cells, bad
numbers, duplicate Emp No, formula cell, unknown column, Emp No as number or text), template content (columns follow the category's allowed types,
formula-looking names written as text). Integration (`chams_test`): bulk save writes one OPENING row per filled cell with audit; a second save of the
same cell is skipped as "already recorded"; one failing employee does not roll back another; scope refusal; the ledger sum equals the entered days.
Component: grid (locked cells, unsaved count), import dialog (preview, errors, confirm). E2e: choose department with children -> fill -> save; download
template -> upload -> preview -> confirm. Gates: `npm run lint`, `NODE_ENV=production npm run build`, `Version.MD`, phase checklist.

## Assumptions (my reading; each to be confirmed or corrected)

- **O-A1** "Old leave" means the **balance on the day before credits start**, not the history of leave taken.
- **O-A2** One date of the balance for the whole save or file (default 31 Dec 2026).
- **O-A3** The screen and the file only add first opening balances; corrections are adjustments (existing dialog).
- **O-A4** Only leave types that keep a balance appear as columns; types like maternity (per occasion) do not.
- **O-A5** Campus-wide `HR.LEAVE.ADJUST` is needed to save (same as the single dialog); a department-scoped HR user can open the screen read-only but not save.
- **O-A6** The upload is not stored; the preview lives 15 minutes.

## Left to the builder

Column widths, the grid's keyboard behaviour (Tab across a row), exact messages, the sheet's colours, fixture data, how the preview token is stored.

## Questions for the owner (with a simple example)

Answered 2026-11-25 (the owner accepted every suggestion):

| # | Question | Example | Answer |
| --- | --- | --- | --- |
| O1 | May I add the npm package `exceljs` (read / write `.xlsx`)? | HR downloads "Nursing_opening_balances.xlsx", fills 40 rows in Excel, uploads it. Without it only CSV files work. | **Yes**, `exceljs` is approved. |
| O2 | Default date of the balance 31 Dec 2026? | Anil has 5 CL left on 31 Dec 2026; credits start on 1 Jan 2027, so the date must be before it. | **Yes**; HR may change it, always before 1 Jan 2027. |
| O3 | A saved balance is wrong. | Anil's CL was saved as 5 but the old sheet says 6. | The cell is locked; HR posts **Adjustment +1** with a reason (existing dialog). History: 5, then +1. |
| O4 | A file with some bad rows: save the good ones or refuse the whole file? | 100 rows; 3 have an unknown Emp No. | **Save the 97 good rows**, list the 3 with the reason, give a file to fix and upload again. |

Changes made while planning (builder-level, not new owner questions): the preview is **stateless** (the screen keeps the checked rows and sends them back
on Confirm; the server checks every row again, so nothing is trusted from the browser and no token or stored file is needed); the whole feature needs the
**campus-wide** `HR.LEAVE.ADJUST` right (to open the screen as well as to save, simpler than the read-only idea in O-A5).
