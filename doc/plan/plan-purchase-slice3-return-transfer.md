# Purchase & Pharmacy — Slice 3: Purchase return and stock transfer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Two new documents in the Purchase module: a **purchase return** (stock sent back to a supplier against a goods receipt, GST reversed, with a **debit note** number) and a **stock transfer** (stock moved between any two stores of the campus, no GST), each with list, view, print and a billing-desk style entry screen.

**Architecture:** `src/features/purchase/` gains `purchaseReturnService` and `stockTransferService` with their repositories. Stock changes only through `stockService` (new methods `returnToSupplier`, `transferOut`, `transferIn`, using the ledger values 0147 already added: movement `PURCHASE_RETURN` / `TRANSFER_OUT` / `TRANSFER_IN`, source `PURCHASE_RETURN` / `STOCK_TRANSFER`). Both documents are posted in one step and are append-only (no status, no edit, no delete; a mistake is corrected with a new document). The existing "issue to another store" option of `stockService.move` stays untouched.

**Tech Stack:** Next.js 16 (JS only), MySQL 8 (`mysql2/promise`, no ORM), zod, React Hook Form, shadcn/ui, vitest. No new packages.

**Spec:** `doc/plan/design-purchase-pharmacy-modules.md` (Slice 3). Builds on Slice 2 (`doc/plan/plan-purchase-slice2-purchase.md`, migration 0150 applied to `chams` 2026-12-13): goods receipt tables carry per-line tax and the receiving store.

## Global Constraints

- Same as Slice 2: Controller → Service → Repository; multi-step writes in `withTransaction()`; audit row in the same transaction; authorization in the service per record and campus; money `DECIMAL`, worked out in integer paise in a pure rules module (reuse `lineFigures`, `documentTotals`, `toPaise`, `fromPaise` from `purchase-rules.js` / `stock-rules.js`); numbers from `numberingService.issue()`; lists paginated and date-bounded; no hard-coded hex; shadcn only; no new package; every screen follows the Procedure billing desk (`src/features/billing/components/billing-screen.jsx`, standing user rule) and reuses the Slice 2 purchase components where they fit.
- Stock quantity changes only through `stockService`; never negative; every change has a `stock_ledger` row in the same transaction. Posted documents are never updated or deleted.
- Migrations: existing applied files are never edited; new file is `0151` (`0149` stays reserved/held in `database/ops/pending/`). **Do not run `npm run db:migrate` on `chams`** until tried on a copy and the user says so.
- **Tests are written, not run** unless the user approves. **No `git add` / `git commit`**. No browser, no Playwright. Before finishing: `npm run lint`, `npm run build`, tick this checklist, add to `Version.MD` (Unreleased).
- Employees by Emp No only (not relevant); login page untouched.

## Decisions made here (my calls — change any before approval)

1. **A return must name a goods receipt line** (design). It sends back a batch from that receipt's store; quantity ≤ received − already returned, and ≤ that store's on-hand of the batch. The supplier is the receipt's supplier (not chosen).
2. **Credit value**: free units come back first at no credit; only returned units beyond the line's remaining free units earn credit, at the line's net rate (`taxable_amount ÷ billed quantity`). So for a line with free quantity `F`, cumulative returned `R`: credit units = `max(0, R − F)` (cumulative; each return posts the difference). GST is reversed at the line's own GST rate; the CGST/SGST-or-IGST split copies the receipt line (igst > 0 → IGST). Odd paisa to SGST, document total rounded to the rupee with signed `round_off`, exactly as in the GRN.
3. **Expired or near-expiry stock can be returned** (that is the usual reason); a **transfer refuses an expired batch** (write it off instead), as `stockService.move` does.
4. **Return number series `DEBIT_NOTE` ("DN")** and transfer series `STOCK_TRANSFER` ("ST"), both new. Optional field "Supplier credit note no." on a return.
5. **Transfer is single-step and immediate** (design): OUT of the source and IN to the destination in one transaction; source ≠ destination; both active stores (`is_store = 1`) of the campus. No per-store user scoping exists today, so any holder of `PUR.TRANSFER.ADD` may move between any two stores (open point).
6. **Rights** `PUR.RETURN.{ACCESS,VIEW,ADD,PRINT}` and `PUR.TRANSFER.{ACCESS,VIEW,ADD,PRINT}`, granted to SUPER_ADMIN and ADMIN; roles holding `PUR.GRN.ADD` are NOT given them automatically (a return is a different power).
7. **Idempotent saves**: `request_id CHAR(36)`, `UNIQUE(campus_id, request_id)` on both headers; a replay returns the existing document (same pattern as the PO/GRN services).

**Approval needed (CLAUDE.md "flag before"):** schema change (migration 0151), two new series, new permissions. Approving this plan approves those.

## Review Focus

1. Two returns (or a return and a sale) racing for the same batch must never drive a store below zero or return more than was received — lock order: the receipt's lines in id order, then batch ids ascending, then store rows by (batch id, department id). (Tasks 3, 4)
2. Free-first credit maths over several partial returns: sum of credits over all returns of a line never exceeds the line's billed value, and a full return of a line credits exactly the line's `taxable_amount` and tax. (Task 2)
3. Header totals = sum of lines; debit-note total equals taxable + tax + round_off; the 0151 CHECKs hold for every document. (Tasks 1, 4)
4. A transfer between two stores locks both stores' rows in one global order so a transfer A→B and B→A cannot deadlock; source ≠ destination; expired batch refused. (Tasks 3, 5)
5. Cross-campus ids (receipt, line, batch, store) refused with 404/validation, never read or written; replay by `request_id` returns the original document and writes nothing. (Tasks 4, 5)

---

### Task 1: Migration 0151, series, permissions

**Files:** Create `database/migrations/0151_purchase_returns_and_stock_transfers.sql`, `database/ops/verify-purchase-returns.sql`, `src/features/purchase/integration/return-transfer-schema.test.js`; modify `database/seeds/numbering-prefixes.js`, `src/features/numbering-series/constants/numbering-series.js`, `src/constants/permission-catalogue.js` (and the Purchase role-editor menu entries there).

**Interfaces — Produces:** tables `purchase_returns` (campus_id, return_no UNIQUE per campus, receipt_id FK, supplier_id, department_id, return_date, supplier_credit_note_no NULL, reason, discount/taxable_total, cgst_total, sgst_total, igst_total, round_off, total_amount, request_id, created_by/at), `purchase_return_lines` (return_id, line_no, receipt_line_id FK, item_id, batch_id, quantity, credit_quantity, unit_cost, gst_rate, taxable_amount, cgst_amount, sgst_amount, igst_amount, line_total), `stock_transfers` (campus_id, transfer_no, from_department_id, to_department_id, transfer_date, reason NULL, request_id, created_by/at, CHECK from ≠ to), `stock_transfer_lines` (transfer_id, line_no, item_id, batch_id, quantity). Series `DEBIT_NOTE` and `STOCK_TRANSFER`; the 8 permission codes.

- [ ] **Step 1:** Write the migration following 0150's style (header comment, refuse-before-changing guards are not needed — all new tables). CHECKs: `quantity > 0`, `credit_quantity ≤ quantity`, header `total_amount = taxable_total + cgst_total + sgst_total + igst_total + round_off`, `ABS(round_off) ≤ 0.50`, line `line_total = taxable_amount + cgst_amount + sgst_amount + igst_amount`, not both CGST/SGST and IGST on a line, transfer `from_department_id <> to_department_id`. Indexes on receipt_id, batch_id, (campus_id, return_date), (campus_id, transfer_date). Insert permissions with `INSERT IGNORE` and grant to SUPER_ADMIN/ADMIN exactly like 0150 lines 214–236.
- [ ] **Step 2:** Add both series (default prefixes "DN", "ST", `live: true`), seed prefixes, catalogue entries (module `PUR`) and role-editor menu rows; keep the catalogue-vs-migration comparison test passing.
- [ ] **Step 3:** `verify-purchase-returns.sql`: SELECT-only checks returning zero rows when healthy (header total vs line sums, line vs receipt line receipt/batch/item match, credit totals ≤ receipt line value, transfer lines with batch not in campus).
- [ ] **Step 4:** Integration schema test: insert one return and one transfer by hand (valid) and assert each CHECK refuses a bad row (total mismatch, from = to, credit_quantity > quantity, duplicate request_id). Run: not run — `npm run test:integration -- return-transfer-schema`.

### Task 2: Rules, constants, validation

**Files:** Create `src/features/purchase/rules/return-rules.js`, `rules/transfer-rules.js`, `test/return-rules.test.js`, `test/transfer-rules.test.js`; modify `constants/purchase-constants.js` (paths, `PAGE_SIZE` reuse), `validations/purchase-validation.js`, `test/purchase-validation.test.js`.

**Interfaces — Produces:** `returnableQuantity({ received, freeQuantity, returned, onHand })` → max units now returnable = `min(received − returned, onHand)`; `creditUnits({ billedQuantity, freeQuantity, returnedBefore, quantity })` → credit units of this return = `max(0, returnedBefore + quantity − freeQuantity) − max(0, returnedBefore − freeQuantity)`, clamped to `billedQuantity`; `returnLineFigures({ receiptLine, creditUnits, supply })` → `{ taxableAmount, cgstAmount, sgstAmount, igstAmount, lineTotal }` strings via `lineFigures` (rate = line taxable ÷ billed quantity in paise, the final unit absorbing the rounding remainder so a full return credits exactly the line's taxable amount); `returnTotals(lines)` via `documentTotals`; `canTransfer({ onHand, quantity, expired, sameStore })`. Zod: `saveReturnSchema` (`receiptId`, `returnDate`, `supplierCreditNoteNo?`, `reason` ≥ 3, `lines[{receiptLineId, quantity}]`, `requestId` uuid), `saveTransferSchema` (`fromDepartmentId`, `toDepartmentId`, `transferDate`, `reason?`, `lines[{batchId, quantity}]`, `requestId`), `returnFilterSchema`, `transferFilterSchema`.

- [ ] **Step 1:** Tests first (named assertions, exact values): full return of a line with F=2 free, billed 10 at taxable 100.00 → credit 100.00 exactly; three partial returns 1, 3, 6 of a line (billed 8, free 2, received 10) credit units 0, 2, 6 → total 8; odd paisa goes to SGST; igst line stays IGST; quantity > returnable refused; `creditUnits` never negative; transfer same store / expired / over on-hand refused.
- [ ] **Step 2:** Implement the pure functions above (integer paise only; no float); add constants `RETURN_STATUS`-free paths `/purchase/returns`, `/purchase/transfers` and zod schemas (reuse `uuid`, date and reason helpers already in `purchase-validation.js`).
- [ ] **Step 3:** Verify by hand-walking each test; `npx eslint` on the files.

### Task 3: Stock service additions and repositories

**Files:** Modify `src/features/inventory/services/stockService.js`, `src/features/inventory/repositories/stockRepository.js` (only if a batch/store listing is missing), `src/features/inventory/test/stock-service.test.js`; create `src/features/purchase/repositories/purchaseReturnRepository.js`, `repositories/stockTransferRepository.js`.

**Interfaces — Produces:** `stockService.returnToSupplier(conn, actor, { batch, departmentId, quantity, returnId, returnNo })` (ledger `PURCHASE_RETURN` negative, source `PURCHASE_RETURN`; allowed for an expired batch); `stockService.transferOut(conn, actor, { batch, departmentId, quantity, transferId, transferNo })` and `transferIn(...)` (ledger `TRANSFER_OUT` / `TRANSFER_IN`, source `STOCK_TRANSFER`; `transferOut` refuses an expired batch); `stockService.lockStoreBatches(conn, actor, [{batchId, departmentId}])` locking batches ascending then store rows by (batch id, department id) and returning a Map keyed `batchId:departmentId` with `qtyOnHand`. Repositories: insert/get/list (paginated, date-bounded, campus-scoped) for returns, return lines, transfers, transfer lines; `getReceiptLinesForUpdate(receiptId)` ordered by id (`FOR UPDATE OF l` when joined); `sumReturnedByReceiptLine(lineIds)`; `findReturnByRequestId`, `findTransferByRequestId`.

- [ ] **Step 1:** Unit tests (mocked repositories, as the existing stock-service tests): return posts a negative RECEIPT-style ledger row with the store balance after; refuses below zero; transfer pair writes OUT then IN and both balances; expired batch refused for transfer, allowed for return; `lockStoreBatches` order.
- [ ] **Step 2:** Implement the three stock methods on top of the existing private `changeStock`; implement the repositories (SQL only, named columns, bounded lists, `FOR UPDATE OF <alias>` on any joined locking select — never lock joined master rows).
- [ ] **Step 3:** `npx eslint` clean; hand-check SQL columns against migration 0151.

### Task 4: Purchase return service and actions

**Files:** Create `src/features/purchase/services/purchaseReturnService.js`, `test/purchase-return-service.test.js`, `integration/purchase-return.test.js`; modify `actions/purchase-actions.js`.

**Interfaces — Produces:** `purchaseReturnService.{formOptions(actor), receiptForReturn(actor, receiptId), save(actor, input), listRecent(actor, filter), get(actor, id), document(actor, id)}`; actions `savePurchaseReturnAction(input)`. Consumes Task 2 rules, Task 3 stock/repositories, `numberingService.issue(conn, {documentType: "DEBIT_NOTE"})`.

- [ ] **Step 1:** Unit tests: every method refuses without its right (`PUR.RETURN.*`) and across campuses (404); a receipt of another campus is not found; quantity beyond returnable refused with the item name; line of another receipt refused; duplicate receipt line in one payload refused; header totals equal line sums; replay by `requestId` returns the existing return and writes nothing (incl. the duplicate-key-after-rollback path, looked up outside the rolled-back transaction as in `goodsReceiptService`); audit row in the same transaction; supply split copied from the receipt line.
- [ ] **Step 2:** Implement `save`: permission → parse → one `withTransaction`: lock the receipt's lines in id order, lock stock via `lockStoreBatches` for the receipt's store, read already-returned quantities, compute with Task 2, refuse over-return, issue the DN number, insert header + lines, call `stockService.returnToSupplier` per line (ascending batch id), audit `PURCHASE_RETURN_SAVED`. The store and supplier come from the receipt, never from the client.
- [ ] **Step 3:** Integration tests (not run): full return restores nothing but reduces store stock and writes the ledger row; two concurrent returns of the same line (6 + 6 of 10) → exactly one succeeds; return larger than on-hand (stock already sold) refused; replay; free-first credit over two partial returns. `npx eslint`.

### Task 5: Stock transfer service and actions

**Files:** Create `src/features/purchase/services/stockTransferService.js`, `test/stock-transfer-service.test.js`, `integration/stock-transfer.test.js`; modify `actions/purchase-actions.js`.

**Interfaces — Produces:** `stockTransferService.{formOptions(actor, { fromDepartmentId }), save(actor, input), listRecent(actor, filter), get(actor, id), document(actor, id)}`; `saveStockTransferAction(input)`. `formOptions` returns the campus's active stores and, for the chosen source, its batches with on-hand (quantity > 0, not expired).

- [ ] **Step 1:** Unit tests: rights `PUR.TRANSFER.*`; source = destination refused; a department that is not an active store of this campus refused; over on-hand refused naming the item/batch; expired refused; one batch twice in a payload refused (merge on the screen); replay; audit.
- [ ] **Step 2:** Implement `save`: parse → `withTransaction`: lock via `lockStoreBatches` over both stores (global order), validate, issue `STOCK_TRANSFER` number, insert header + lines, `transferOut` then `transferIn` per line, audit `STOCK_TRANSFERRED`.
- [ ] **Step 3:** Integration tests (not run): quantities and ledger rows for both stores; A→B and B→A in parallel complete without deadlock errors surfacing as 500; total stock of the batch unchanged; transfer refused when it would empty below zero; replay.

### Task 6: Navigation, rights helpers and route shell

**Files:** Modify `src/constants/nav.js` (Purchase module: add "Purchase returns" `/purchase/returns` and "Stock transfers" `/purchase/transfers` with their ACCESS/ADD gates, remove the two `soon` entries), `src/constants/test/purchase-module.test.js`; create `src/features/purchase/pages/return-rights.js`, `transfer-rights.js`, and `loading.js` for `/purchase/returns`, `/purchase/returns/new`, `/purchase/returns/[id]`, `/purchase/transfers`, `/purchase/transfers/new`, `/purchase/transfers/[id]` under `src/app/(portal)/(purchase)/purchase/` (reuse the shared skeletons). Do **not** add `page.js` files here (Tasks 7, 8).

- [ ] **Step 1:** Edit nav and tests; update the Purchase landing cards in `purchase-home-page.js` if it lists links from nav.
- [ ] **Step 2:** `npx eslint`; hand-check `moduleForPath` for the new URLs.

### Task 7: Purchase return screens

**Files:** Create `src/features/purchase/components/return-screen.jsx`, `return-lines-table.jsx`, `return-list.jsx`, `pages/return-list-page.js`, `return-new-page.js`, `return-view-page.js`, `return-print-page.js`, route `page.js` re-exports under `purchase/returns/…`, `test/return-screen.test.jsx`, `e2e/purchase-return.spec.js`.

**Interfaces — Consumes:** Task 4 service/actions, `savePurchaseReturnAction`, Task 2 `returnLineFigures`/`returnTotals` for live totals (screen == server), Slice 2 components (`po-totals`, lookups, status/notify patterns).

- [ ] **Step 1:** Component tests: choosing a receipt loads its lines with received / already returned / on hand / returnable; quantity capped at returnable; credit total and tax split match the rules for a free-quantity line; Save disabled without reason or quantity; payload shape (`receiptLineId`, `quantity`, `requestId` kept on retry); offline blocks Save.
- [ ] **Step 2:** Build the billing-desk layout: header (receipt picker with supplier, store, invoice shown read-only; date; supplier credit note no.; reason), lines grid, totals panel, confirm dialog, `SavingOverlay`, `useOnlineStatus`, `notifyWithAction` with Print. List: filter by date/supplier/return no., paginated. View and print (debit note: both GSTINs, per-line tax columns, totals, reason; PrintSheet/PrintFacts as the PO print).
- [ ] **Step 3:** `npx eslint`; write the e2e spec (skips when no receipt fixture exists), not run.

### Task 8: Stock transfer screens

**Files:** Create `src/features/purchase/components/transfer-screen.jsx`, `transfer-list.jsx`, `pages/transfer-list-page.js`, `transfer-new-page.js`, `transfer-view-page.js`, `transfer-print-page.js`, route `page.js` re-exports under `purchase/transfers/…`, `test/transfer-screen.test.jsx`, `e2e/purchase-transfer.spec.js`.

- [ ] **Step 1:** Component tests: choosing the source store loads its batches; destination excludes the source; quantity capped at on-hand; adding the same batch twice merges the quantities; Save disabled until at least one line; payload shape and retry `requestId`; offline blocks Save.
- [ ] **Step 2:** Build the billing-desk layout (From store, To store, date, reason; batch lookup showing item, batch no., expiry, on-hand; lines grid; confirm dialog; Print action). List, view and print (no GST columns).
- [ ] **Step 3:** `npx eslint`; e2e spec written, not run.

### Task 9: Documentation, release notes and verification

**Files:** Create `doc/plan/runbook-purchase-slice3-migration.md`; modify `Version.MD` (Unreleased: Added — Purchase returns with debit notes, stock transfers), `doc/plan/open-questions.md`, `doc/plan/design-purchase-pharmacy-modules.md` (Slice 3 status line), this checklist, the memory note `project_purchase-pharmacy-modules-design.md` (status line only).

- [ ] **Step 1:** Runbook: back up; run `npm run db:migrate` on a COPY first, run `database/ops/verify-purchase-returns.sql` (expect zero rows), then `npm run db:seed` (new series), restart the app; 0151 only adds tables so there is no data conversion; failure → restore the backup.
- [ ] **Step 2:** `npm run lint` and `npm run build` must pass; list the new tests and commands (`npm test`, `npm run test:integration`, `npm run test:e2e`); do not run them.
- [ ] **Step 3:** Record the open points below in `doc/plan/open-questions.md`; update the checklist and `Version.MD`.

## Open points (not decided — recorded in `doc/plan/open-questions.md`, do not guess)

- Whether a transfer needs a receiving acknowledgement (design open point) and whether users should be limited to the stores they work in.
- Whether returned stock may leave a store that is not the one the goods were received into (not built: the return always comes from the receipt's store).
- Valuation of free goods on return (free units are returned first at no credit — a simplification).
- Whether the supplier's own credit note value must be captured and reconciled against the debit note.
- Debit-note print layout until the business supplies a format.

## Checklist

- [x] Task 1 — Migration 0151, series, permissions
- [x] Task 2 — Rules, constants, validation
- [x] Task 3 — Stock service additions and repositories
- [x] Task 4 — Purchase return service and actions
- [x] Task 5 — Stock transfer service and actions
- [x] Task 6 — Navigation, rights helpers, route shell
- [x] Task 7 — Purchase return screens
- [x] Task 8 — Stock transfer screens
- [x] Task 9 — Docs, release notes, lint and build

Tests written, NOT run (run only when decided): `npm test` (src/features/purchase/test: return-rules, purchase-return-service, return-screen, transfer-rules, stock-transfer-service, transfer-screen, purchase-validation; src/constants/test: purchase-module, purchase-permissions; src/features/inventory/test/stock-service); `npm run test:integration` (src/features/purchase/integration: return-transfer-schema, purchase-return, stock-transfer); `npm run test:e2e` (e2e/purchase-return.spec.js, e2e/purchase-transfer.spec.js). Runbook: `doc/plan/runbook-purchase-slice3-migration.md`.
