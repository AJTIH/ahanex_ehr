# Attendance sheet (slice 6) — month grid for HR, with Excel, PDF and Print

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (or subagent-driven-development). Repo rules (CLAUDE.md) override skill defaults: **the user commits manually (no `git add`/`commit`); tests are written, none run until the user approves; only `npm run lint` and `NODE_ENV=production npm run build` are run.** No migration, no new right, no new table.

**Request (2026-11-25):** the attendance report like `design_templates/attendance_arking/Attendance_Reports.PNG` — a month grid (one row per employee, one column per day showing the HR code, totals P / HD / OFF / H / HP / LV / A / ESI / Calc. Days / Days on the right) for the whole campus, organization-wise, department-wise and child-department-wise, with Excel, PDF and Print.

**Approved design (2026-11-25):** a second view on `/hr/attendance-report` (`?view=sheet`), same organization → department → child departments → month picker, same `HR.ATTENDREPORT.VIEW` data scope. "Whole campus" = nothing selected (everything the actor's scope allows). Screen pages 50 people; Excel / PDF / Print cover the whole selection. PDF is a real file made with **PDFKit** (new dependency, approved). Downloads come from a route handler that checks scope on the server and are audited.

**Goal:** HR can open a month grid for any organization/department, and export or print it.

**Architecture:** reuse `readTeamDayRows` (day codes per person for a page of people, 3 reads per page) behind a new `listSheet` in `teamAttendanceCore`; one pure totals function; one export model shared by the screen, the Excel builder and the PDF builder so the three can never disagree.

**Tech Stack:** Next.js 16 route handler, `exceljs` (installed), `pdfkit` (new), shadcn `Button`/`Table`, Vitest.

## Global Constraints
- Employees are shown by **Emp No only** (never Emp ID); no pay/medical/identity data.
- Operational lists are paginated and bounded by date; exports bounded by `MAX_SHEET_PEOPLE = 1500` (over → `errors.validation`, message asks to pick an organization or department).
- Authorization in the service per request: `requireScope(actor, "HR.ATTENDREPORT.VIEW")`; ids outside scope → NOT_FOUND. Controller → service → repository layering; SQL only in the repository.
- Theme tokens only (no hard-coded hex) on screen; the Excel/PDF files may use fixed colours.
- Money none. Timestamps/date handling unchanged (IST month bounds from `monthBounds`).
- `pdfkit` reads font files from disk: add it to `serverExternalPackages` in `next.config.mjs`.

## Assumptions to record in `doc/plan/open-questions.md` (HR to confirm)
Totals from each day's HR code (`row.statusCode`, `row.leave`):
- **P** = P, LC, ODP, MPP, OHP (a late day is still a worked day) · **HD** = HD, CHD, EGHD (each counts 0.5 in Calc. Days) · **OFF** = WOFF, NOFF, COFF, DOFF · **H** = H · **HP** = HP · **A** = A, UA · **ESI** = ESI · **LV** = approved leave days with a paid leave code (leave tenths ÷ 10; LWP and ESI excluded) · NJ, RD, NR, IP, `-`, MP count nowhere.
- Half-day leave (tenths 5): LV +0.5; the other half → P +0.5 when punched; when not punched (HDCL/HDSL) it pays nothing and counts in no column. *(Ruling during build: the first draft put it in HD, which would have shown 0.5 and paid 0.25.)*
- **Calc. Days = P + 0.5×HD + OFF + H + HP + LV** (matches the screenshot: 19+0+5+0+0+2 = 26; 18+0.5+5+2 = 25.5). **Days** = days in the month.

## Review Focus
- Employee joined/left mid-month → NJ/RD cells, excluded from totals, Days still = month length.
- Selection with 0 people → empty-state on screen, export still works (header + "No employees") rather than a crash.
- Selection > 1500 people → refused with a clear message, audited nothing, no partial file.
- `format` other than `xlsx`/`pdf`, bad month, organization/department outside scope → 400 / 404, never a 500 or a leaked file.
- Names/Emp No with leading `=`, `+`, `-`, `@` in Excel → written as text (no formula injection).

## File structure
| File | Responsibility |
| --- | --- |
| `src/features/attendance/rules/sheet-totals.js` (new) | pure: `sheetTotals(rows, monthDays)` |
| `src/features/attendance/rules/sheet-model.js` (new) | pure: `buildSheetModel(data)` → one shape for screen/Excel/PDF; `SHEET_CODE_TONE` |
| `src/features/attendance/repositories/teamAttendanceRepository.js` (mod) | `listPeople` option `maxLimit` |
| `src/features/attendance/services/teamAttendanceCore.js` (mod) | `listSheet(visible, query, monthText, nowMs, { all })` |
| `src/features/attendance/services/attendanceReportService.js` (mod) | `getSheet`, `getSheetForExport` |
| `src/features/attendance/lib/sheet-xlsx.js` (new) | `buildSheetWorkbook(model) → Buffer` (ExcelJS) |
| `src/features/attendance/lib/sheet-pdf.js` (new) | `buildSheetPdf(model) → Promise<Buffer>` (PDFKit) |
| `src/app/api/attendance/sheet/route.js` (new) | GET download |
| `src/features/attendance/components/attendance-sheet-table.jsx` (new) | the grid |
| `src/features/attendance/components/attendance-sheet-actions.jsx` (new, client) | view switch + Excel / PDF / Print buttons |
| `src/features/attendance/pages/attendance-sheet-view.js` (new) | server view for `?view=sheet` |
| `src/features/attendance/pages/attendance-report-page.js` (mod) | render sheet view when `view=sheet` |
| `src/features/attendance/components/team-attendance-toolbar.jsx` (mod) | optional `view` prop kept in the URL |
| `package.json`, `next.config.mjs`, `Version.MD`, `doc/plan/*` (mod) | dependency, external package, docs |

---

### Task 1: Totals and export model (pure)

**Files:** Create `rules/sheet-totals.js`, `rules/sheet-model.js`; Test `src/features/attendance/test/sheet-totals.test.js`, `sheet-model.test.js`.

**Interfaces:**
- Produces: `sheetTotals(rows: DayRow[], monthDays: number) → { P, HD, OFF, H, HP, LV, A, ESI, calcDays, days }` (numbers; halves allowed; `calcDays` rounded to 1 decimal).
- Produces: `buildSheetModel({ month, scopeText, generatedAtText, days: string[], people: [{ empNo, fullName, departmentName, month: { rows, summary } | null }] }) → { title, subtitle, monthLabel, dayColumns: [{ date, day: number, weekday }], rows: [{ empNo, fullName, departmentName, cells: [{ code, tone }], totals | null }], legend: [{ code, label }] }`. A person with `month: null` (outside employment all month) gets all-blank cells and `totals: null`. `legend` = only codes that occur, labelled via `HR_CODE_LABEL`.
- Consumes: `row.statusCode`, `row.leave` from `buildRows`; `HR_CODE_LABEL`, `monthLabel` from `roster-text`.

- [ ] **Step 1: Write failing tests** — `sheet-totals.test.js`: (a) the Deepak case (19×P/LC mix, 5 WOFF, 2 `CL` leave rows tenths 10, 4 A, month 30) → `{P:19,HD:0,OFF:5,H:0,HP:0,LV:2,A:4,ESI:0,calcDays:26,days:30}`; (b) Ajith with one `HD` → `calcDays: 25.5`; (c) a `HCL` row (leave tenths 5, status HALF_LEAVE) → LV 0.5 and P 0.5; an `HDCL` row → LV 0.5, HD 0.5; (d) NJ/RD/NR/IP/`-`/MP rows change nothing; (e) `LWP` and `ESI` leave are not in LV (ESI counts in ESI). `sheet-model.test.js`: weekday/day columns for 2026-11 (30 columns, 1 Nov = Sun); legend lists only used codes; `month: null` person → blank cells and `totals: null`; tones: A→`danger`, LC/HD/EGHD→`warn`, WOFF/NOFF/COFF/H→`off`, HP→`warn`, leave codes→`leave`, P→`none`.
- [ ] **Step 2:** write both modules with the signatures above (plain JS, no classes, no React/DB imports).
- [ ] **Step 3:** (not run — repo rule) leave tests ready; report the command `npx vitest run src/features/attendance/test/sheet-`.

### Task 2: Service — scoped sheet read (screen page + whole-selection export)

**Files:** Modify `teamAttendanceRepository.js` (`listPeople` gets `maxLimit = 100` in its options; `limitOf(limit, maxLimit)`), `teamAttendanceCore.js`, `attendanceReportService.js`; Test `test/attendance-report-service.test.js` (extend) and `integration/team-attendance-repository.test.js` (extend, not run).

**Interfaces:**
- Produces `listSheet(visible, query, monthText, nowMs, { all = false } = {}) → { state:"OK", month, current, ...monthNavigation, organizations, departments, selected, days: string[], people: [{ employmentId, empNo, fullName, departmentName, month }], page: { page, pageSize: 50, total } }`. `all:false` pages 50 (`query.page`); `all:true` reads up to `MAX_SHEET_PEOPLE = 1500` people and throws `errors.validation("Too many employees for one sheet (n). Choose an organization or a department.")` when `total` exceeds it — checked **before** reading day rows. Day rows are read in chunks of 100 people via `readTeamDayRows` (never one query per person).
- Produces `attendanceReportService.getSheet(actor, query, monthText, { nowMs })` and `getSheetForExport(actor, query, monthText, { nowMs })` — both use `visibleFor(actor)`; `getSheetForExport` also calls `auditService.recordSafe({ actorUserId: actor.id, campusId, eventType: "ATTENDANCE_SHEET_EXPORTED", entityType: "attendance_sheet", metadata: { month, organizationId, departmentId, includeChildren, people: total } })` after a successful read (copy the field shape of the existing `recordSafe` use in `requireScope`/services; no names or values in metadata).
- `MAX_SHEET_PEOPLE` exported from `constants/attendance-constants.js`.

- [ ] **Step 1: Write failing tests** (mock repos as the existing report-service tests do): scope applied (department outside scope → NOT_FOUND); no VIEW → FORBIDDEN; `all:true` with total 1501 → validation error and `readTeamDayRows` not called; export with 230 people reads in 3 chunks; audit recorded once on export and never on `getSheet`; empty selection → `people: []`.
- [ ] **Step 2:** implement as specified. `days` = `bounds.days`.
- [ ] **Step 3:** extend the integration test: `listPeople` with `maxLimit: 1500, limit: 1500` returns more than 100 rows when seeded (written, not run).

### Task 3: Excel and PDF builders (pdfkit approved)

**Files:** Create `lib/sheet-xlsx.js`, `lib/sheet-pdf.js`; modify `package.json`, `next.config.mjs`; Test `test/sheet-xlsx.test.js`, `test/sheet-pdf.test.js`.

**Interfaces:**
- Consumes `buildSheetModel` output (Task 1).
- Produces `buildSheetWorkbook(model) → Promise<Buffer>`: one sheet; rows 1–3 = title, scope line, "Generated …"; header row = Emp No, Name, Department, day numbers (weekday on a second header line), P, HD, OFF, H, HP, LV, A, ESI, Calc. Days, Days; code cells filled by tone (fixed pastel colours); frozen panes after Name; legend sheet "Legend". **Every string cell is written as text and any value starting with `= + - @` is prefixed with `'`-safe handling (set `{ richText }`/string type, never a formula).**
- Produces `buildSheetPdf(model) → Promise<Buffer>`: A4 landscape (A3 when > 31 columns never occurs; 31 day columns + 10 totals fit A4 landscape at 6.5 pt), header block on every page (title, scope, month), table header repeated on every page, rows never split, page "n of m" footer, legend at the end; Helvetica (no font files).
- `npm install pdfkit` (approved) and add `serverExternalPackages: ["pdfkit"]` to `next.config.mjs` (merge with any existing value).

- [ ] **Step 1: Write failing tests:** xlsx — load the buffer back with ExcelJS: header cells in order, a row's code cells and totals, a name `=HYPERLINK("x")` is read back as that literal string, empty model → one "No employees" row. pdf — buffer starts with `%PDF`, page count ≥ 2 for 120 rows (count `/Type /Page` occurrences), empty model produces a valid PDF.
- [ ] **Step 2:** `npm install pdfkit`; implement both builders.

### Task 4: Download route

**Files:** Create `src/app/api/attendance/sheet/route.js`; Test `src/features/attendance/test/sheet-route.test.js`.

**Interfaces:** `GET /api/attendance/sheet?format=xlsx|pdf&organization=&department=&children=0&month=YYYY-MM&q=` wrapped in `withApi`, `requireUserOrThrow()`; calls `attendanceReportService.getSheetForExport`, `buildSheetModel`, then the matching builder. Headers: correct `Content-Type`, `Content-Disposition: attachment; filename="attendance-sheet-<scope>-<YYYY-MM>.<ext>"` (scope slug = ascii letters/digits/hyphen only, ≤ 40 chars), `X-Content-Type-Options: nosniff`, `Cache-Control: private, no-store`. Unknown/missing `format` → `errors.validation`. Query parsing identical to `TeamListView` (`idOf`, `children !== "0"`, `q` ≤ 60 chars).

- [ ] **Step 1: Write failing tests** (mock the service + builders): xlsx and pdf headers; `format=csv` → 400; service NOT_FOUND → 404 body, no file; filename slug strips quotes/CR/LF from a department name.
- [ ] **Step 2:** implement; follow `src/app/api/leave/opening/template/route.js`.

### Task 5: Screen — Sheet view, switch, export bar, print

**Files:** Create `components/attendance-sheet-table.jsx`, `components/attendance-sheet-actions.jsx`, `pages/attendance-sheet-view.js`; modify `pages/attendance-report-page.js`, `components/team-attendance-toolbar.jsx`; Test `test/attendance-sheet-table.test.jsx`, `test/attendance-sheet-actions.test.jsx`.

**Interfaces:**
- `AttendanceSheetTable({ model })` — server-safe presentational; shadcn `Table` inside a horizontally scrollable container; sticky Emp No + Name columns; header shows day number and weekday; cell tone classes from theme tokens (`text-destructive` A, `text-warning` LC/HD/EGHD/HP, `text-muted-foreground` off codes, `text-primary` leave, normal P); totals columns sticky-right not required. Each cell carries `title` with the code's meaning for hover. Legend under the table. Empty list → "No employees for this selection."
- `AttendanceSheetActions({ query: string, view: "summary"|"sheet" })` (`"use client"`): `Tabs`/segmented `Button`s "Summary | Sheet" (navigate with `view`), and **Excel**, **PDF** (plain links `/api/attendance/sheet?format=…&<query>`, `download`), **Print** (`window.print()`); all hidden in print (`print:hidden`).
- `AttendanceSheetView({ actor, query })` — mirrors `TeamListView` (same query parsing, same NOT_FOUND / VALIDATION fallbacks), calls `attendanceReportService.getSheet`, shows toolbar + actions + table + `Pager` (noun "employees"). Print rules: `print:` utilities hide sidebar/toolbar/pager (check the portal layout and add `print:hidden` to its sidebar/header if absent), landscape via a small `@page { size: landscape }` rule in `globals.css` scoped to a `.attendance-sheet-print` wrapper class if possible, otherwise global print rule noted in the diff. The print shows the whole page of 50 plus a header block (title, scope, month); for the whole selection the user uses PDF.
- `TeamAttendanceToolbar` gets optional `view` prop; `go()` adds `view=sheet` to the URL when it is `"sheet"`.
- `attendance-report-page.js`: `first(query.view) === "sheet"` → `AttendanceSheetView`, else the existing `TeamListView` unchanged.

- [ ] **Step 1: Write failing tests:** table renders 30 day headers + 10 total headers, an `A` cell has the destructive class, empty state text; actions: Excel/PDF `href` carry the current query and `format`, Print calls `window.print`, summary/sheet switch navigates with `view`.
- [ ] **Step 2:** implement. Use existing shadcn components only; generate none new unless one is missing and its deps are installed (otherwise stop and ask).

### Task 6: Docs, checks, wrap-up

**Files:** `Version.MD`, `doc/plan/phase-1-platform-foundation.md` (checklist), `doc/plan/open-questions.md` (the assumptions above, plain English with the 26 / 25.5 examples), this plan's checklist, `doc/plan/plan-hrm-attendance-report-s5.md` (one line pointing here).

- [ ] **Step 1:** add the e2e spec `e2e/attendance-sheet.spec.js` (written, not run): open `/hr/attendance-report?view=sheet`, see grid headers, Excel and PDF links respond 200 with the right content type.
- [ ] **Step 2:** `npm run lint` — expect 0 errors. `NODE_ENV=production npm run build` — expect success (verifies `pdfkit` external config).
- [ ] **Step 3:** `Version.MD` entry (Keep a Changelog, new unreleased/next heading in the existing format); update checklists.
- [ ] **Step 4:** report to the user: files added, assumptions to confirm, test commands (`npm test`, `npm run test:integration`, `npm run test:e2e`) — none run.

## Self-review notes
Spec coverage: whole campus / organization / department / child department → Tasks 2 + 5 (existing selection logic); Excel → Task 3; PDF (PDFKit) → Task 3; Print → Task 5; scope, audit, bounded export → Task 2/4; docs → Task 6. Names consistent: `listSheet`, `getSheet`, `getSheetForExport`, `buildSheetModel`, `buildSheetWorkbook`, `buildSheetPdf`, `MAX_SHEET_PEOPLE`.
