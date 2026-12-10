# IP service entry grid — Implementation Plan

> For agentic workers: execute task by task. Tick the boxes as you go. Project rules override skill ceremony: the user commits manually, and
> **unit / integration / e2e tests are written but not run until the user approves** (`CLAUDE.md`). Run only `npm run lint` and `npm run build` before finishing.

**Goal:** on Service entry, an inline grid that saves several services in one go under one numbered **Service #**, with pending orders loadable into the grid, a list of previous entries and a print slip.

**Architecture:** `ipServiceService` stays the only writer of orders, service lines and the new numbered header `ip_service_batches`. The single-line `perform` is split into an internal `performIn(...)` that both `perform` (kept) and the new `enterBatch` call, so every rule lives in one place. Each line is still one `ip_service_entries` row (so the part bill and the IP bill are unchanged) with a link to its header.

**Tech stack:** Next.js 16 JS, MySQL 8 (`mysql2`), zod, shadcn, vitest.

**Spec:** `doc/plan/design-ip-service-entry-grid.md` (approved 2026-12-07). Migration number **0135**.

## Global constraints

- Layering: action → service (permission, zod, rules, one `withTransaction`, audit in the same transaction) → repository (SQL only). Money in paise; amounts and discounts are worked out on the server, never trusted from the form.
- **All or nothing:** one transaction writes the number (`numberingService.issue(conn, { campusId, documentType: "IP_SERVICE" })`), the header, every line and the order fulfilments; any refused row rolls everything back and the message names the row ("Row 3: …").
- 1–30 rows. Per row the rules of today's single entry: active procedure of this campus, rate within the procedure's lowest–highest, quantity 1–99, active doctor and department of this campus, date/time not in the future (5 minutes' grace) and not before the admission, and the campus "allow entry without an order" policy for a row with no order.
- A row with `orderId` must be a waiting (`ORDERED`) order of this admission for the same procedure; an order appears at most once in a save; it is moved to `PERFORMED` in the same transaction and a 409 ("just handled by someone else") rolls the save back.
- **Discount:** `discountPercent` (0–100, 2 decimals) needs `IP.SERVICE.EDIT` (checked once, before anything is written) and a reason when above 0; amount = `discountOf(amount, { type: "PERCENT", value })` from `ip-room-rent/rules/rent-rules.js`; net = amount − discount.
- The header is never edited or deleted. Lines are cancelled one by one as today (`cancelEntry`, which reopens their order).
- Double submit: `requestId` (UUID made when the form opens, renewed after a save) with a unique index; a repeat is a 409 "already saved".
- Number series `IP_SERVICE`, prefix `SE`, width 6. New right `IP.SERVICE.PRINT`.
- The grid never shows co-pay, tax, authority, insurance or package columns.
- Never run the app or tests on your own; do not `git add` / commit.

## Review focus (each has a test in its task)

1. A refused row saves nothing at all (no header, no line, no order moved, no number used) — Task 3 / 6.
2. An order is fulfilled once: the same order twice in one save is refused; an order handled by someone else rolls the save back — Task 2 / 3 / 6.
3. A discount without the right is refused; a discount needs a reason; the server's amount is used — Task 2 / 3.
4. A second save with the same request id takes one entry — Task 3 / 6.
5. A row dated in the future or before the admission is refused — Task 3.
6. The single-line `perform` behaves exactly as before the split — Task 3.

---

### Task 1: Migration 0135, numbering series, print right

**Files:** Create `database/migrations/0135_ip_service_batches.sql`; Modify `src/features/numbering-series/constants/numbering-series.js`, `database/seeds/numbering-prefixes.js`, `src/constants/permission-catalogue.js`.

- [x] Header comment in the style of 0133 (what, why, tables, rights).
- [x] `ip_service_batches(id, campus_id, admission_id, service_no VARCHAR(20), entry_at DATETIME(3), request_id CHAR(36) NULL, created_at DATETIME(3), created_by)`; unique `(campus_id, service_no)` and `(campus_id, request_id)`; FKs to campuses, admissions, users; index `(admission_id, created_at)`.
- [x] `ALTER TABLE ip_service_entries ADD COLUMN batch_id BIGINT UNSIGNED NULL`, FK to the header, index `(batch_id)`.
- [x] Insert `IP.SERVICE.PRINT` ("Print a service entry slip") and grant it to SUPER_ADMIN and ADMIN.
- [x] `numbering-series.js`: `IP_SERVICE { title: "IP service entry number", description: "The number of each service entry saved on an admission (one entry can hold several services).", defaultPrefix: "SE", width: 6, live: true }`; add `["IP_SERVICE", "SE"]` to `DEFAULT_PREFIXES`.
- [x] Catalogue: `IP.SERVICE.PRINT`.
- [x] After approval run `npm run db:migrate` and `npm run db:seed`; check the `IP_SERVICE` prefix row and the right.

### Task 2: Validation and rules

**Files:** Modify `src/features/ip-service/validations/service-validation.js`; Create `src/features/ip-service/rules/service-batch-rules.js`; Tests `test/service-batch-validation.test.js`, `test/service-batch-rules.test.js`.

**Produces:**
- `batchSchema` — `{ requestId (uuid), entryDate?, entryTime? (both or neither), rows: [row] (1–30) }`; `row` = `{ orderId?, procedureId, quantity, rate (money text), doctorId?, departmentId?, performedDate?, performedTime? (both or neither), discountPercent? (blank → null; 0–100, up to 2 decimals), discountReason? (≤ 150) }`. Refinements: a discount above 0 needs a reason (error on that row's `discountReason`); no `orderId` repeated.
- `rowLine({ rate, quantity, discountPercent })` → `{ amount, discountAmount, netAmount }` as money text (paise maths; `discountOf` for the percent).
- `batchTotals(lines)` → `{ gross, discount, net }`.
- `rowTime({ entryDate, entryTime, performedDate, performedTime, now, admittedAt })` → `{ at: Date }` or `{ error }` ("The time cannot be in the future", "before the admission"): the row's own date, else the entry's, else now (clinic clock, +05:30).

- [x] Tests first: the schema accepts a normal batch; refuses 0 and 31 rows, a quantity 0 or 100, a bad rate, a half-given date/time, a repeated order (review focus 2), a discount above 0 with no reason, a discount above 100 or with 3 decimals (focus 3); `rowLine` works in paise (`rate 33.33 × 3`, 10 % rounding); `rowTime` for blank, own date, future (focus 5), before admission, and the 5-minute grace.
- [x] Implement.

### Task 3: Repository and service

**Files:** Modify `repositories/ipServiceRepository.js`, `services/ipServiceService.js`, `actions/ip-service-actions.js`; Tests `test/ip-service-service.test.js` (extend), `test/ip-service-batch-service.test.js` (new).

**Consumes:** Task 1 tables, Task 2 schema and rules.

**Produces:**
- `ipServiceRepository`: `insertBatch({ campusId, admissionId, serviceNo, entryAt, requestId, createdBy }, conn)`; `insertEntry` also takes `batchId`, `discountAmount`, `discountReason`, `netAmount` (default = no discount, as today); `mapEntry` returns `batchId`; `listBatches(admissionId, conn)` → `[{ id, serviceNo, entryAt, createdByName, lines: [entry] }]` newest first (bounded: 100 headers); `getBatchWithLines(id, conn)`; `getAdmissionForService` also returns `consultantDoctorId`.
- `ipServiceService.performIn(actor, conn, admission, row, ctx)` (internal, not exported on the object): everything `perform` does after parsing — procedure lookup, rate range, order fulfilment, amount, insert, audit `IP_SERVICE_ENTERED` — where `ctx = { departments, doctors, allowDirect, batchId?, performedAt, discount? }`; `perform` is rewritten to call it with `batchId` null.
- `ipServiceService.enterBatch(actor, admissionId, input)` — right `IP.SERVICE.ADD`; `IP.SERVICE.EDIT` when any row has a discount; returns `{ id, serviceNo, lines, total }`; audit `IP_SERVICE_BATCH_ENTERED` (number, row count, total).
- `ipServiceService.forAdmission` also returns `batches` (previous entries with totals of their lines that stand), `earlierLines` (lines with no batch), `consultantDoctorId`, and `rights.print`.
- `ipServiceService.slip(actor, batchId)` — right `IP.SERVICE.PRINT`; the header, its lines, the patient and totals; 404 for another campus; audit `IP_SERVICE_SLIP_PRINTED`.
- `actions`: `enterServiceBatchAction(admissionId, data)`.

- [x] Tests first (repositories mocked): `enterBatch` — writes the header, a line per row with `batchId` and the audit; takes the number from `IP_SERVICE`; **a refused row rolls back**: make row 2 fail the rate check and assert nothing was left (the transaction helper rejects and no later write ran) and the message starts "Row 2:" (focus 1); a repeated `requestId` → 409 (focus 4); an order is moved once and a lost race (`moveOrder` false) rolls back with 409 (focus 2); a discount without `IP.SERVICE.EDIT` is refused before any write, with it the discount and net come from the server (focus 3); future and pre-admission rows refused (focus 5); a row without an order is refused when direct entry is off; a doctor or department of another campus is refused; an admission that does not stand is refused; authorization cases for `enterBatch` and `slip`.
- [x] Regression (focus 6): keep every existing `perform`, `cancelEntry` and `discount` test unchanged and green in the extended file; add one that `perform` still writes `batchId: null`.
- [x] Implement. Load the departments and doctors once per save. Wrap each row's failure as `errors.validation("Row N: …")` keeping the original status code; the audit of each line is the existing one.

### Task 4: The grid and the screen

**Files:** Create `components/service-grid.jsx`, `components/previous-entries.jsx`; Modify `components/admission-services.jsx`, `pages/services-page.js`, `pages/admission-services-page.js`.

**Consumes:** `forAdmission` data (Task 3), `enterServiceBatchAction`.

- [x] State of the grid lives in `AdmissionServices` (`rows`, plus the entry date/time and a `requestId` made with `crypto.getRandomValues` as in the IP advance form); the grid component renders and edits it; the orders table "Enter service" button becomes **Add to grid**; `?order=` loads that order as the first row.
- [x] Header strip: patient, IP no., room / bed, consultant, admitted on, **Service #** ("given when saved", the number after saving) and the entry date / time inputs (default now, max now).
- [x] Grid rows (shadcn `Field`/`Input`/`SearchableSelect`): Date/time (defaults to the entry's), Procedure (searchable; shows its group and category under the name; picking it fills the standard rate), Doctor (defaults to the consultant), Units, Rate (editable inside the limits shown as a hint), Disc % (only when `rights.discount`; a reason box appears when above 0), Amount (live, read-only), remove. Total row. Buttons: **Add row**, **Add pending orders** (adds every waiting order not already in the grid), **Save**, **Clear**; Save disabled while pending or with no row. Rows from an order lock their procedure and show "Order #n".
- [x] After a successful save: a notice with the Service # and a **Print slip** link, the grid clears, a new `requestId`; `router.refresh()`.
- [x] `previous-entries.jsx`: entries grouped by Service # (date, entered by, total, expandable lines with a cancel action as today, **Print slip** with the print right) and an "Earlier lines" group; the existing totals stay. The old `EntryDialog` is removed; order, discount-line and cancel dialogs stay.
- [x] Mobile: rows stack as cards; light and dark; no hard-coded colours; keyboard: Enter in the last cell adds a row.

### Task 5: Service slip

**Files:** Create `pages/service-slip-page.js`; route `src/app/(portal)/(ip)/ip/services/slip/[id]/page.js`.

- [x] `PrintSheet` titled "Service entry slip": number `SE…`, entry date/time, patient facts (name, age / gender, UHID, IP no., room / bed, consultant), a table of the lines that stand (time, service, category, doctor, units, rate, discount, net), the total, "entered by"; cancelled lines are shown struck through and not totalled. Needs `IP.SERVICE.PRINT`; back goes to `/ip/services?patient=<IP no>`.

### Task 6: Integration test, docs, finish

**Files:** Create `src/features/ip-service/integration/service-batch.test.js`; Modify `Version.MD`, this plan's checkboxes.

- [x] Integration (MySQL `chams_test`, written, not run): a batch of three rows (one from an order) writes one header and three lines with `batch_id`, the order is `PERFORMED`, the number matches the series; a batch whose second row has a bad rate leaves **no** header, no lines, the order still `ORDERED` and the sequence unused (focus 1); the same order twice in one save is refused and an order already performed by another save rolls back (focus 2); a discount row stores the server's discount, net and reason; the part bill and `ipBillService` see the lines (the same totals as the sum of the rows); the same `requestId` twice takes one batch (focus 4); cancelling a line of a batch reopens its order and drops it from the totals.
- [x] `Version.MD` entry under Unreleased.
- [x] `npm run lint` and `npm run build` must pass. Report the test commands.

## Self-review

- Spec coverage: grid, one save, numbered entry (T1–T4), pending orders (T3, T4), same per-row rules (T2, T3), discount with right and reason (T2, T3), previous entries and cancel (T3, T4), slip (T5). Non-goals untouched.
- Interfaces: `batchSchema` / `rowLine` / `rowTime` (T2) are used by `enterBatch` (T3); `forAdmission`'s `batches`, `earlierLines`, `consultantDoctorId`, `rights.print` (T3) are used by the screen (T4); `slip` (T3) by the slip page (T5).
- Ruling: grid state lives in `AdmissionServices` (not inside the grid) so the orders table can add rows to it; cost if wrong: none.
