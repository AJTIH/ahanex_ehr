# Purchase & Pharmacy — Slice 2: Purchase module Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A new **Purchase** module (own entry in the module picker, own sidebar) with purchase orders, direct purchase orders, reorder-level (ROL) purchase orders, goods receipts (GRN) against a PO and direct GRN, all with GST worked out on the server.

**Architecture:** One new feature folder `src/features/purchase/` owns `purchase_orders`, their lines, and (taking over from `inventory/services/receiptService.js`) the goods receipt tables `purchase_receipts` / `purchase_receipt_lines`, which are extended in place. Stock still changes only through `stockService.receiveBatch` inside the GRN transaction. A PO is a promise (no stock effect); a GRN is the stock event. Screens copy the Procedure billing desk (`src/features/billing/components/billing-screen.jsx`), as every transaction screen must.

**Tech Stack:** Next.js 16 (JS only), MySQL 8 (`mysql2/promise`, no ORM), zod, React Hook Form, shadcn/ui, vitest. No new packages.

**Spec:** `doc/plan/design-purchase-pharmacy-modules.md` (approved 2026-12-12), Slice 2. Builds on Slice 1 (`doc/plan/plan-purchase-slice1-foundation.md`, migrations 0146–0148 applied to `chams` on 2026-12-13).

## Global Constraints

- Layering Controller (Server Action / page) → Service (rules, authorization, audit) → Repository (SQL only); multi-step writes in `withTransaction()`; audit row in the same transaction; authorization in the service, per record and campus (CLAUDE.md rules 3–6).
- Money is `DECIMAL`, worked out in integer paise in a pure rules module, never float; document numbers from `numberingService.issue()` (`document_sequences … FOR UPDATE`); lists paginated and date-bounded; no hard-coded hex; shadcn components only; no new package without approval.
- Posted documents are append-only: a GRN is never edited or deleted; a PO is edited only while DRAFT; cancel/close keep the row with a reason, who and when.
- Stock quantity changes only through `stockService` (never write `department_stock` / `stock_ledger` from purchase code). A GRN's store comes from `storeMapService.resolveDepartment(conn, actor, "PURCHASE", requestedDepartmentId)`.
- No approval workflow: the approvals engine is not a general engine (CLAUDE.md rule 9). A PO is issued by someone holding `PUR.PO.ADD`, recorded (who, when) and audited. Approval limits are an open point, not built.
- Existing applied migrations are never edited. New files start at `0150` (`0149` is reserved by `database/ops/pending/0149_drop_stock_batch_quantity.sql`; `database/migrate.js` records files one by one, so that file still applies when it is moved later).
- **Tests are written, not run** until the user approves (CLAUDE.md). **No `git add` / `git commit`**. No browser, no Playwright. Before finishing: `npm run lint`, `npm run build`, tick this checklist, add the release to `Version.MD`.
- **Do not run `npm run db:migrate` on `chams`** until the new migration has been tried on a copy and the user says so.
- Employees are shown by Emp No only (not relevant here); the login page is untouched.

## Decisions made here (my calls — change any of them before approval)

1. **Extend `purchase_receipts` in place; do not rename it** to `goods_receipts` (design said "renamed/extended"). A rename touches the ledger `source_type PURCHASE_RECEIPT`, reports and every query for no behaviour gain. The screen and menu say "Goods receipt (GRN)". Existing receipts become `receipt_type = 'DIRECT'`.
2. **Receipt number series stays `GOODS_RECEIPT` ("GR")**; one new series `PURCHASE_ORDER` ("PO").
3. **Free quantity** (`free_quantity`) adds stock on the same batch at the same unit cost and is not billed or counted against the PO's ordered quantity. Stock in = `quantity + free_quantity`. (Valuing free goods at the paid rate is a known simplification.)
4. **Over-receipt is refused**: `received_quantity + quantity ≤ ordered_quantity` per PO line. Short supply is ended by closing the PO with a reason.
5. **Tax split** is worked out on the server from the supplier's `state_code` and the campus `state_code` (0148): same state → CGST + SGST (half each, the odd paisa goes to SGST); different → IGST. If either state is missing the save is refused with "Set the clinic state / supplier state first" — never guessed.
6. **Round-off**: the document total is rounded to the nearest rupee; `round_off` holds the difference and is shown.
7. **Reorder** is per store: shortfall = `reorder_level − (store quantity + open PO quantity still to receive for that store)`; suggested quantity = `items.reorder_quantity`, or the shortfall when that is 0.
8. Old route `/clinic/inventory/receipts` stays and redirects to `/purchase/receipts`; the Clinic nav item "Purchase receipts" moves to the Purchase sidebar. `INV.RECEIPT.*` rights stay and are copied to `PUR.GRN.*` by the migration.

**Approval needed (CLAUDE.md "flag before"):** this plan changes the DB schema (migration 0150), moves existing functionality (`inventory/services/receiptService.js`, `receipt-screen.jsx`, `receipts-page.js` and their actions move into `src/features/purchase/`), and adds a module and permissions. Approving this plan approves those.

## Review Focus

1. **Two GRNs against the same PO line at the same moment must not receive more than ordered** — the PO row is locked first, then its lines in id order; the second waits and then sees the updated received quantity. (Task 4)
2. **Missing state code on supplier or clinic, and a supplier in the same state:** refuse, never guess; CGST + SGST equals the tax exactly, including odd paise. (Tasks 2, 3, 4)
3. **Header totals equal the sum of the line figures** (taxable, CGST, SGST, IGST) and `total_amount = taxable + tax + round_off`, for both PO and GRN. (Task 2)
4. **A CANCELLED or CLOSED PO cannot be received; a PO with a receipt cannot be cancelled; a GRN cannot name a store other than the PO's.** (Tasks 3, 4)
5. **Reorder never double-orders:** an item already covered by open PO quantity is not suggested; an item with no preferred supplier is shown for a supplier to be chosen, never silently dropped; inactive items and suppliers are excluded. (Task 5)

---

## File Structure

| Area | Create | Modify |
| --- | --- | --- |
| Migration | `database/migrations/0150_purchase_orders_and_goods_receipts.sql` | — |
| Rules | `src/features/purchase/rules/purchase-rules.js` | — |
| Constants / validation | `src/features/purchase/constants/purchase-constants.js`, `src/features/purchase/validations/purchase-validation.js` | `src/features/numbering-series/constants/numbering-series.js`, `database/seeds/numbering-prefixes.js`, `src/constants/permission-catalogue.js` |
| Repositories | `src/features/purchase/repositories/purchaseOrderRepository.js`, `goodsReceiptRepository.js`, `reorderRepository.js` | `src/features/inventory/repositories/stockRepository.js` (receipt functions removed) |
| Services | `src/features/purchase/services/purchaseOrderService.js`, `goodsReceiptService.js`, `reorderService.js` | `src/features/inventory/services/receiptService.js` (deleted), `inventory/actions/inventory-actions.js` (receive action removed) |
| Actions | `src/features/purchase/actions/purchase-actions.js` | — |
| Components | `src/features/purchase/components/{po-screen,po-lines-table,po-totals,po-list,po-row-actions,grn-screen,grn-lines-table,grn-list,reorder-screen,item-lookup,supplier-lookup,pending-orders}.jsx` | `inventory/components/receipt-screen.jsx` (deleted) |
| Pages / routes | `src/features/purchase/pages/*.js`; `src/app/(portal)/(purchase)/{layout.js,loading.js,purchase/…}` (shape of `(ip)`) | `src/app/(portal)/(clinic)/clinic/inventory/receipts/page.js` (redirect) |
| Nav | — | `src/constants/nav.js`, `src/constants/test/*module*.test.js` |
| Tests | `src/features/purchase/test/*.test.js`, `src/features/purchase/integration/*.test.js`, `e2e/purchase-*.spec.js` | `test-support/` fixtures as needed |
| Docs | `doc/plan/runbook-purchase-slice2-migration.md` | `Version.MD`, `doc/plan/open-questions.md`, this file's checklist |

---

### Task 1: Migration 0150 — purchase orders, receipt extensions, series, permissions

**Files:** Create `database/migrations/0150_purchase_orders_and_goods_receipts.sql`. Modify `database/seeds/numbering-prefixes.js` (add `["PURCHASE_ORDER", "PO"]`) and `src/features/numbering-series/constants/numbering-series.js` (add `PURCHASE_ORDER`: title "Purchase order number", defaultPrefix `PO`, width 7, `live: true`).

**Interfaces:**
- Produces tables and columns every later task uses:
  - `purchase_orders(id, campus_id, po_no VARCHAR(20), po_type ENUM('REGULAR','DIRECT','REORDER'), supplier_id, department_id /*receiving store*/, po_date DATE, expected_date DATE NULL, status ENUM('DRAFT','ISSUED','PARTLY_RECEIVED','CLOSED','CANCELLED'), supply_type ENUM('INTRA','INTER'), subtotal, discount_total, taxable_total, cgst_total, sgst_total, igst_total, round_off, total_amount (all DECIMAL(12,2)), notes VARCHAR(250) NULL, issued_at/issued_by NULL, closed_at/closed_by/close_reason NULL, cancelled_at/cancelled_by/cancel_reason NULL, `request_id CHAR(36) NULL` with `UNIQUE(campus_id, request_id)` (a double click makes one PO), created_at/created_by, updated_at, UNIQUE(campus_id, po_no))`. The number is issued when the PO is created, so a draft already has one and `po_no` is NOT NULL.
  - `purchase_order_lines(id, po_id, line_no, item_id, hsn_code VARCHAR(8) NULL, ordered_quantity INT UNSIGNED, received_quantity INT UNSIGNED DEFAULT 0, unit_cost DECIMAL(10,2), discount_percent DECIMAL(5,2) DEFAULT 0, gst_rate DECIMAL(5,2), taxable_amount, cgst_amount, sgst_amount, igst_amount, line_total (DECIMAL(12,2)), UNIQUE(po_id, line_no), CHECK(received_quantity <= ordered_quantity))`.
  - `purchase_receipts` gains: `receipt_type ENUM('PO','DIRECT') NOT NULL DEFAULT 'DIRECT'`, `po_id NULL` (FK), `department_id NULL→NOT NULL after backfill` (FK; the store received into), `supply_type ENUM('INTRA','INTER') NOT NULL DEFAULT 'INTRA'`, `request_id CHAR(36) NULL` with `UNIQUE(campus_id, request_id)`, `discount_total`, `taxable_total`, `cgst_total`, `sgst_total`, `igst_total`, `round_off` (DECIMAL(12,2) DEFAULT 0). Existing `total_amount` stays the payable total.
  - `purchase_receipt_lines` gains: `po_line_id NULL` (FK), `free_quantity INT UNSIGNED NOT NULL DEFAULT 0`, `discount_percent DECIMAL(5,2) DEFAULT 0`, `hsn_code VARCHAR(8) NULL`, `taxable_amount`, `cgst_amount`, `sgst_amount`, `igst_amount`, `line_total`. Existing rows are backfilled: `taxable_amount = line_amount`, tax columns 0, `line_total = line_amount`.
  - Permissions (module `PUR`): `PUR.ACCESS`, `PUR.PO.{ACCESS,VIEW,ADD,EDIT,CANCEL.ADD,CLOSE.ADD,PRINT}`, `PUR.REORDER.{ACCESS,ADD}`, `PUR.GRN.{ACCESS,VIEW,ADD,PRINT}`; granted to `SUPER_ADMIN` and `ADMIN`; every role that holds `INV.RECEIPT.ACCESS/VIEW/ADD` also gets `PUR.ACCESS` and `PUR.GRN.ACCESS/VIEW/ADD`.
- Consumes: Slice 1 tables `departments`, `suppliers.state_code`, `campuses.state_code`, `gst_rates`.

- [ ] **Step 1: Write the migration.** Header comment states what and why, tables altered/created, and the safety rule. Backfill `purchase_receipts.department_id` from the Main store (department coded `MAIN` of the campus; if a campus has receipts but no Main store, the migration stops with a clear `SIGNAL` message, as 0146/0147 do). Use the guard pattern of 0147 (refuse before changing anything). Check constraints: all amounts `>= 0`; `received_quantity <= ordered_quantity`; `gst_rate BETWEEN 0 AND 100`.
- [ ] **Step 2: Series and permissions.** Seed constant + series constant as above; add the permission codes to `src/constants/permission-catalogue.js` (module `PUR`, descriptions in plain words) — the catalogue and the migration must list the same codes.
- [ ] **Step 3: Test.** Integration test `src/features/purchase/integration/purchase-schema.test.js`: after the rebuilt test database, a PO and line insert works; `received_quantity > ordered_quantity` is refused; a second PO with the same `(campus_id, po_no)` is refused; the 14 `PUR` permission codes exist and `ADMIN` holds them. Unit test: every code in the migration appears in the catalogue (read the SQL file, compare — see how `0148` is checked in `src/constants/test/`).
- [ ] **Step 4: Verify (do not run).** `database/ops/verify-purchase-receipts.sql`: read-only query returning rows for any `purchase_receipts` row with `department_id` NULL, any receipt whose lines' `line_total` sum differs from `total_amount - round_off` for migrated rows, and any receipt with `receipt_type <> 'DIRECT'` right after migration. Zero rows expected.

### Task 2: Pure rules, constants and validation

**Files:** Create `src/features/purchase/rules/purchase-rules.js`, `src/features/purchase/constants/purchase-constants.js`, `src/features/purchase/validations/purchase-validation.js`; tests `src/features/purchase/test/purchase-rules.test.js`, `purchase-validation.test.js`.

**Interfaces (all money in paise inside, strings `"123.45"` outside, reusing `toPaise` / `fromPaise` from `inventory/rules/stock-rules.js`):**
- Produces `purchase-rules.js`:
  - `supplyType(supplierStateCode, clinicStateCode) → "INTRA" | "INTER" | null` (null when either is blank → caller refuses).
  - `lineFigures({ quantity, unitCost, discountPercent, gstRate, supply }) → { gross, discount, taxable, cgst, sgst, igst, lineTotal }` — `gross = quantity × unitCost`; `discount = round-half-up(gross × percent/100)`; `taxable = gross − discount`; `tax = round-half-up(taxable × rate/100)`; INTRA: `cgst = floor(tax/2)`, `sgst = tax − cgst`, `igst = 0`; INTER: `igst = tax`; `lineTotal = taxable + tax`.
  - `documentTotals(lines) → { subtotal, discountTotal, taxableTotal, cgstTotal, sgstTotal, igstTotal, roundOff, totalAmount }` — sums of the line figures; `totalAmount = round to nearest rupee(taxable + tax)`, `roundOff = totalAmount − (taxable + tax)` (may be negative).
  - `poStatusAfterReceipt(lines /* { orderedQuantity, receivedQuantity } */) → "PARTLY_RECEIVED" | "CLOSED"`; `canTransition(from, action) → boolean` for actions `issue | edit | cancel | close | receive` over the five statuses.
  - `reorderShortfall({ reorderLevel, onHand, openOrdered }) → number` (0 when covered); `suggestedQuantity({ shortfall, reorderQuantity }) → number`.
- Produces `purchase-constants.js`: `PO_TYPES`, `PO_STATUSES` (value + label + badge tone), `RECEIPT_TYPES`, `PAGE_SIZE = 25`, `paths` (all `/purchase/…` routes, one place).
- Produces `purchase-validation.js` (zod v4, `{ error: … }` style): `poLineSchema`, `savePoSchema` (`poType`, `supplierId`, `departmentId`, `poDate`, `expectedDate`, `notes`, `lines` 1–100, `requestId` uuid, `intent: "DRAFT" | "ISSUE"`), `updatePoSchema`, `reasonSchema` (3–250 chars), `grnLineSchema` (adds `poLineId?`, `batchNo`, `expiryDate?`, `mrp`, `quantity ≥ 1`, `freeQuantity ≥ 0`), `saveGrnSchema` (`receiptType`, `poId?`, `supplierId`, `supplierInvoiceNo`, `invoiceDate`, `departmentId?`, `notes`, `lines`, `requestId`), `reorderCreateSchema` (`departmentId`, `groups: [{ supplierId, lines: [{ itemId, quantity }] }]`, `requestId`), `poFilterSchema`. Blank optional numbers become `null`, never 0 (see master-crud-pattern note).

- [ ] **Step 1: Write failing tests** for the rules, named for what they prove, with these exact values: `lineFigures({quantity:10, unitCost:"12.50", discountPercent:"10", gstRate:"12", supply:"INTRA"})` → gross `125.00`, discount `12.50`, taxable `112.50`, tax `13.50`, cgst `6.75`, sgst `6.75`; a taxable of `10.10` at 5% INTRA → tax `0.51` (rounded half-up from 0.505), cgst `0.25`, sgst `0.26` (**odd paisa to SGST**, cgst+sgst = tax); INTER → igst = tax, cgst = sgst = `0.00`; `documentTotals` of two lines with taxable+tax `112.50+13.50` and `100.10+5.01` rounds `231.11` → `231.00`, `roundOff "-0.11"`; `supplyType("32","32")` → INTRA, `("32","33")` → INTER, `("", "32")` and `(null,"32")` → null; `poStatusAfterReceipt` with one line short → PARTLY_RECEIVED, all complete → CLOSED; `canTransition("CANCELLED","receive")` false, `("ISSUED","edit")` false, `("DRAFT","edit")` true; `reorderShortfall({reorderLevel:20,onHand:5,openOrdered:10})` → 5 and `({20,5,15})` → 0.
- [ ] **Step 2:** Implement until they pass in principle (do not run; they are run on approval). Validation tests: blank optional ids → `null`; a PO with 0 lines refused; `quantity: "0"` refused; negative `freeQuantity` refused; `expiryDate` accepted only as `YYYY-MM-DD`.

### Task 3: Repositories and the purchase order service

**Files:** Create `purchaseOrderRepository.js`, `goodsReceiptRepository.js` (receipt SQL moved from `stockRepository.js`: `insertReceipt`, `insertReceiptLine`, `listReceipts` — remove them there), `purchaseOrderService.js`, `actions/purchase-actions.js` (PO actions); tests `purchase-order-service.test.js` (unit, repositories mocked, using `authorizationCases`), `src/features/purchase/integration/purchase-order.test.js`.

**Interfaces:**
- Consumes: `purchase-rules.js`, `masterRepository.getSupplier/getItem/listSuppliers/listItems`, `storeMapService.resolveDepartment(conn, actor, "PURCHASE", requestedId)`, `gstRateService.assertUsable(conn, campusId, rate)`, `gstRateService.optionsFor(campusId)`, `numberingService.issue(conn, { campusId, documentType: "PURCHASE_ORDER" })`, `withTransaction`, `auditService.record`, `getRequestContext`, campus `state_code` (read it in the repository: `getCampusTax(campusId) → { stateCode, gstin }`).
- Produces `purchaseOrderService` (every method `(actor, …)`, permission first):
  - `formOptions(actor) → { today, suppliers, stores, items, gstRates }` — `PUR.PO.ADD`; `stores` are the departments mapped to PURCHASE (`storeMapService`); each item carries `defaultGstRate`, `hsnCode`, `unit`, `preferredSupplierId`, `lastCost` (most recent receipt line unit cost, or null).
  - `list(actor, filter) → { rows, total, page, pageSize }` — `PUR.PO.VIEW`; filters status, supplier, store, `from`/`to` (default last 30 days, never unbounded), `q` (PO no).
  - `get(actor, id) → { po, lines, receipts }` — `PUR.PO.VIEW`; 404 `AppError` code `PURCHASE_ORDER_NOT_FOUND` for another campus.
  - `save(actor, input)` — `PUR.PO.ADD`; `intent DRAFT` → status DRAFT; `intent ISSUE` → ISSUED; **a DIRECT PO is only created with intent ISSUE** (refused as DRAFT). One transaction: resolve store, check supplier active and of this campus, items active, GST rates usable, `supplyType` (refuse when null: "Set the clinic state and the supplier's state first."), compute with the rules, issue number, insert header + lines, audit `PURCHASE_ORDER_CREATED` (+ `…_ISSUED`). A repeated `requestId` returns the existing PO (idempotent double click, using `purchase_orders.request_id` from Task 1).
  - `update(actor, id, input)` — `PUR.PO.EDIT`; DRAFT only (409 otherwise); same checks; lines replaced; audit.
  - `issue(actor, id)` — `PUR.PO.ADD`; DRAFT → ISSUED, `issued_at/by`; audit.
  - `cancel(actor, id, input)` — `PUR.PO.CANCEL.ADD`; DRAFT or ISSUED with **no received quantity**; reason; audit.
  - `close(actor, id, input)` — `PUR.PO.CLOSE.ADD`; PARTLY_RECEIVED only; reason; audit.
  - `document(actor, id)` — `PUR.PO.PRINT`; the print view data (supplier GSTIN, clinic GSTIN, lines, tax split, totals); audits the print.
- Produces actions in `purchase-actions.js`: `savePurchaseOrderAction`, `updatePurchaseOrderAction`, `issuePurchaseOrderAction`, `cancelPurchaseOrderAction`, `closePurchaseOrderAction` — each `runAction(actor => one service call)` + `revalidatePath(paths.orders)`.

- [ ] **Step 1: Failing tests (unit, mocked repos):** authorization cases for every method (no session, no right, other campus, scoped-only); `save` DIRECT with `DRAFT` refused; `save` with supplier of another campus refused; missing `state_code` refused with the message above and nothing written; an inactive item refused naming it; a retired GST rate refused; header totals equal `documentTotals` of the stored lines; `update` on an ISSUED PO is a 409; `cancel` on a PO with `receivedQuantity > 0` refused; `close` on a DRAFT refused; a repeated `requestId` returns the same PO and writes once.
- [ ] **Step 2: Integration (real MySQL):** create a draft, edit it, issue it, cancel it; two `save` calls with the same `requestId` make one PO; a campus-A user cannot `get` a campus-B PO.
- [ ] **Step 3:** Implement repositories (named columns, no `SELECT *`, `LIMIT`, optional `conn = db` last argument) and the service to pass these.

### Task 4: Goods receipt service (replaces `receiptService`)

**Files:** Create `goodsReceiptService.js`, add GRN actions to `purchase-actions.js`; modify `inventory/actions/inventory-actions.js` (remove the receive action), delete `inventory/services/receiptService.js`; update `inventory/test/stock-service.test.js` (it asserts the `GOODS_RECEIPT` issue call; keep that assertion pointing at the new service), `pharmacy`/`report` tests that import receipt code if any (grep `receiptService`, `listReceipts`); tests `goods-receipt-service.test.js`, `src/features/purchase/integration/goods-receipt.test.js`.

**Interfaces:**
- Consumes: Task 3 repositories/rules; `stockService.receiveBatch(conn, actor, { item, line, receiptId, departmentId })` — **extend it to take `line.quantity + line.freeQuantity` as the stock quantity** and keep its same-batch consistency rule (expiry, cost, MRP, GST rate must match an existing batch number).
- Produces `goodsReceiptService`:
  - `formOptions(actor)` — `PUR.GRN.ADD`; as the PO screen plus `openOrders` (ISSUED / PARTLY_RECEIVED POs of the campus: id, `po_no`, supplier, store, outstanding quantity).
  - `orderForReceipt(actor, poId) → { po, lines /* each with outstanding = ordered − received */ }` — `PUR.GRN.ADD`; refuses CANCELLED / CLOSED / DRAFT.
  - `listRecent(actor, filter)` — `PUR.GRN.VIEW`; paginated, default last 30 days.
  - `get(actor, id)` and `document(actor, id)` — `PUR.GRN.VIEW` / `PUR.GRN.PRINT`.
  - `receive(actor, input) → { id, receiptNo, totalAmount, lineCount, poStatus }` — `PUR.GRN.ADD`. In one transaction: for `receiptType PO`: lock the PO row `FOR UPDATE`, then its lines `FOR UPDATE ORDER BY id`; refuse unless status ISSUED / PARTLY_RECEIVED; the store is the PO's store (a different `departmentId` is refused); each line names a `poLineId` of this PO and `quantity ≤ ordered − received`; the supplier is the PO's. For `DIRECT`: store from `resolveDepartment`, supplier chosen. Both: supplier active and of this campus; invoice date not in the future; same expiry / GST-rate / item rules as today's `receive` (copy them: item active, expiry required when `trackExpiry`, not already expired); GST rates usable; `supplyType` (refuse when null); totals from the rules; issue `GOODS_RECEIPT` number; insert header + lines; `stockService.receiveBatch` per line; for PO receipts add `quantity` to `received_quantity` and set the PO status with `poStatusAfterReceipt` (+ `closed_at` when CLOSED); audit `STOCK_RECEIVED` with `poId`. Duplicate supplier invoice → 409 "This supplier invoice has already been received…" (existing unique key; also map a repeated `requestId`).
- Produces `receiveGoodsAction(data)` in `purchase-actions.js`.

- [ ] **Step 1: Failing unit tests:** authorization cases; PO receipt refused for CANCELLED, CLOSED and DRAFT POs; `quantity` above outstanding refused naming the item; a `poLineId` of another PO refused; a store different from the PO's refused; free quantity adds stock but is not added to `received_quantity`; receiving the whole of every line sets the PO CLOSED, part sets PARTLY_RECEIVED; DIRECT receipt without a mapped PURCHASE store → 409, nothing written; totals equal the rules' output (INTRA and INTER cases, odd paisa); missing state code refused; expired batch refused; same batch number with a different cost refused (existing rule).
- [ ] **Step 2: Integration (real MySQL):** (a) PO of 10, GRN of 6 then 4 → PARTLY_RECEIVED then CLOSED, stock in the PO's store = 10 + free, ledger rows sum to quantity held; (b) **review focus 1:** two concurrent `receive` calls of 6 against a PO line of 10 — exactly one succeeds, the other is refused, `received_quantity` ends at 6 and stock at 6; (c) a migrated old receipt (insert a pre-migration shaped row) still lists with `receipt_type DIRECT` and its total.
- [ ] **Step 3:** Implement; move the receipt SQL into `goodsReceiptRepository.js`; remove the old service, action and the three receipt functions from `stockRepository.js`; fix every caller found by grep.

### Task 5: Reorder (ROL) service

**Files:** Create `reorderRepository.js`, `reorderService.js`; add `createReorderPurchaseOrdersAction` to `purchase-actions.js`; tests `reorder-service.test.js`, `src/features/purchase/integration/reorder.test.js`.

**Interfaces:**
- Consumes: `purchaseOrderService.save`'s internal create function — **export the transaction body as `createPurchaseOrderIn(conn, actor, data)`** from `purchaseOrderService.js` so the reorder service can create several drafts in one transaction without nesting transactions.
- Produces `reorderService`:
  - `suggestions(actor, { departmentId }) → { store, rows: [{ itemId, code, name, unit, onHand, openOrdered, reorderLevel, shortfall, suggestedQuantity, preferredSupplier: { id, name } | null, lastCost, defaultGstRate, hsnCode }] }` — `PUR.REORDER.ADD`; the store must be mapped to PURCHASE (`storeMapService`); only active items with `reorder_level > 0` and `shortfall > 0`; `onHand` = sum of `department_stock.qty_on_hand` of that store; `openOrdered` = sum of `ordered_quantity − received_quantity` over POs of that store in DRAFT, ISSUED, PARTLY_RECEIVED; bounded (`LIMIT 500`), ordered by item name.
  - `createDrafts(actor, input) → { orders: [{ id, poNo, supplierName, lineCount }] }` — `PUR.REORDER.ADD`; one transaction, one DRAFT `REORDER` PO per supplier group (rate = the item's `lastCost`, or refuse the line "Enter the rate" when there is none; GST rate = item default or refuse); a group without a supplier is refused naming the items; an inactive supplier is refused; replay of the same `requestId` returns the same orders.

- [ ] **Step 1: Failing unit tests (review focus 5):** an item whose open PO quantity covers the shortfall is absent; partly covered → suggested = remaining shortfall when `reorder_quantity` is 0, else `reorder_quantity`; inactive item absent; item with no preferred supplier present with `preferredSupplier: null`; `createDrafts` with an unassigned group refused and nothing written; two suppliers → two drafts with the right lines; authorization cases.
- [ ] **Step 2: Integration:** stock 5 / level 20 / open PO 10 → suggestion shortfall 5; after `createDrafts` the same screen no longer suggests it (the new draft counts as open); a batch in another store does not change this store's `onHand`.

### Task 6: Purchase module shell, navigation, route group

**Files:** Modify `src/constants/nav.js` (new module; remove the Clinic nav item "Purchase receipts"), `src/constants/test/` module tests (copy the shape of `clinic-module.test.js`); create `src/app/(portal)/(purchase)/layout.js` and `loading.js` (copy `(ip)`), `purchase/page.js` (landing), `purchase/{orders,orders/new,orders/[id],orders/[id]/print,direct-orders/new,reorder,receipts,receipts/new,receipts/[id],receipts/[id]/print}/page.js` + `loading.js`; modify `clinic/inventory/receipts/page.js` to `redirect(paths.receipts)`; module picker and landing wiring wherever `modules` is read (grep `modulesNavItem` / `moduleForPath` users, e.g. `src/app/modules`).

**Interfaces:**
- Produces module `{ key: "purchase", title: "Purchase", heading: "Ahanex Purchase", url: "/purchase", permission: "PUR.ACCESS", permissionPrefixes: ["PUR."], prefixes: ["/purchase"] }` with groups: **Orders** (Purchase orders `/purchase/orders` `PUR.PO.ACCESS`; New purchase order `/purchase/orders/new` `PUR.PO.ADD`; Direct purchase order `/purchase/direct-orders/new` `PUR.PO.ADD`; Create PO from reorder `/purchase/reorder` `PUR.REORDER.ACCESS`) and **Goods receipt** (Goods receipts `/purchase/receipts` `PUR.GRN.ACCESS`; New goods receipt `/purchase/receipts/new` `PUR.GRN.ADD`). Item `access` codes follow the existing `access:` convention in `nav.js`. `soon` lists "Purchase return" and "Stock transfer" (Slice 3).

- [ ] **Step 1: Failing tests** (extend the nav tests): the module exists with the picker permission; every nav item's `access` code is in the permission catalogue; a user holding only `PUR.GRN.VIEW` sees the module via `permissionPrefixes`; `moduleForPath("/purchase/orders/12")` → purchase; the Clinic module no longer lists "Purchase receipts"; no URL appears twice.
- [ ] **Step 2:** Implement; each page file re-exports from `src/features/purchase/pages/…` like the existing routes; the landing page shows the module's links as cards (copy the IP landing).

### Task 7: Purchase order screens (billing-desk template)

**Files:** Create under `src/features/purchase/`: `pages/{po-list-page,po-new-page,po-edit-page,po-view-page,po-print-page}.js`, `components/{po-screen,po-lines-table,po-totals,po-list,po-row-actions,item-lookup,supplier-lookup}.jsx`; tests `src/features/purchase/test/po-screen.test.jsx`, `e2e/purchase-order.spec.js` (written, not run).

**Interfaces:**
- Consumes: Task 3 actions/service; `src/features/billing/components/billing-screen.jsx` as the layout reference (header card → "Add line" card → lines table → sticky summary card → confirm dialog; `SavingOverlay`, `notifySaved/notifyError`, `useOnlineStatus`, `unwrapAction`); `CommercialDocument` from `src/components/common/commercial-document.jsx` for the print page.
- Produces `PoScreen({ options, mode: "REGULAR" | "DIRECT", initial = null })` — the same component for a new PO, a draft being edited and the direct PO. Header card: supplier (`SupplierLookup`: searchable list showing code, name, GSTIN, state), receiving store select (from `options.stores`), PO date, expected date, notes. "Add item" card: `ItemLookup` (code/name search, shows unit, HSN, last cost), quantity, rate (pre-filled with last cost), discount %, GST % (select from `options.gstRates`, pre-filled from the item default), Add. Lines table (rows editable in place, remove, totals per line with CGST/SGST or IGST columns following the supply type shown in the summary). Summary card: subtotal, discount, taxable, CGST, SGST, IGST, round-off, **Total** — computed live with the **same `purchase-rules.js` functions** the server uses (never a second formula). Buttons: REGULAR → "Save draft" and "Save and issue"; DIRECT → "Issue purchase order" only; edit mode → "Save changes" / "Issue". A banner explains when the supply type cannot be worked out (state code missing) and disables saving. List page: filters (status, supplier, store, dates, PO no), paginated table with status badge, row actions (View, Edit [draft], Issue [draft], Cancel, Close, Print) each gated by the rights and by `canTransition`; cancel/close open a reason dialog.
- View page: header, lines with ordered / received / outstanding, the receipts against it (links), status history from audit fields. Print page: `CommercialDocument` with both GSTINs, state, tax columns, totals in figures and words if the helper exists (otherwise figures only).

- [ ] **Step 1: Failing component tests (RTL, `unwrapAction` mocked as the other screens' tests do):** adding an item shows the line and the live totals match `documentTotals`; changing the supply to INTER swaps the CGST/SGST columns for IGST; direct mode shows only "Issue purchase order"; Save is disabled offline and while pending; the missing-state banner disables Save; a server refusal is shown inline and as a toast; removing the last line disables Save.
- [ ] **Step 2:** Implement. **Step 3:** Write the e2e spec (create supplier-less path is not needed — use seeded supplier/item fixtures like `e2e/gst-rates.spec.js`): create a draft, issue it, see it in the list; a user with `PUR.PO.VIEW` only has no Add button and a direct URL to `/purchase/orders/new` is refused by the server.

### Task 8: Goods receipt screens and the reorder screen

**Files:** Create `pages/{grn-list-page,grn-new-page,grn-view-page,grn-print-page,reorder-page}.js`, `components/{grn-screen,grn-lines-table,grn-list,pending-orders,reorder-screen}.jsx`; delete `inventory/components/receipt-screen.jsx` and `inventory/pages/receipts-page.js` (their route now redirects); tests `grn-screen.test.jsx`, `reorder-screen.test.jsx`, `e2e/purchase-grn.spec.js`, `e2e/purchase-reorder.spec.js` (written, not run).

**Interfaces:**
- Consumes: Tasks 4 and 5 actions; the same billing-desk template and the shared `ItemLookup` / `SupplierLookup` / totals component from Task 7.
- Produces `GrnScreen({ options, initialOrder = null })`: a "Pending purchase orders" card at the top (like the billing desk's pending requests — `PendingOrders` lists ISSUED / PARTLY_RECEIVED POs; "Use" loads `orderForReceipt` and fills supplier, store and lines with outstanding quantity); otherwise a Direct receipt (supplier and store chosen, items added). Header card: supplier, store (fixed and shown read-only for a PO receipt), supplier invoice no., invoice date. Lines table adds batch no., expiry, MRP, quantity, free quantity, rate, discount %, GST %; for PO lines quantity is capped at outstanding in the UI (the server is the authority). Summary identical to the PO screen. "Receive stock" opens a confirm dialog with the totals. After saving: toast with the GRN number and a link to print. `ReorderScreen({ options })`: store select (stores mapped to PURCHASE) → table of suggestions (checkbox per row, editable quantity, supplier select defaulting to the preferred supplier, rows without a supplier flagged) → "Create purchase orders" posts `createDraftsAction` and then shows the created PO numbers as links.

- [ ] **Step 1: Failing component tests:** choosing a pending PO fills the lines and caps quantities; the store select is read-only for a PO receipt; free quantity does not change the line total; a missing batch no. or expiry (for `trackExpiry` items) shows a field error and does not submit; reorder rows without a supplier cannot be created until one is chosen; created drafts are listed after success.
- [ ] **Step 2:** Implement. **Step 3:** e2e specs: receive a PO in two parts and see it go PARTLY_RECEIVED → CLOSED; receive directly; create drafts from reorder.

### Task 9: Documentation, release notes and verification

**Files:** Create `doc/plan/runbook-purchase-slice2-migration.md`; modify `Version.MD` (Unreleased: Added — Purchase module, purchase orders, direct and reorder POs, goods receipts against POs with GST; Changed — Purchase receipts moved to the Purchase module, receipts now record the receiving store and tax split), `doc/plan/open-questions.md` (record the open points below), `doc/plan/design-purchase-pharmacy-modules.md` (Slice 2 status line), this checklist, the memory note `project_purchase-pharmacy-modules-design.md` (status line only).

- [ ] **Step 1:** Runbook: back up; run `npm run db:migrate` on a COPY first (steps and the `verify-purchase-receipts.sql` expectations); failure guidance (0150 refuses before changing anything when a campus has receipts but no Main store; any other SQL error → restore the backup); deploy the new code in the same release (the old receipt screen breaks once the receipt columns change).
- [ ] **Step 2:** `npm run lint` and `npm run build` must pass; list the tests added and the commands to run them (`npm test`, `npm run test:integration`, `npm run test:e2e`); do not run them.
- [ ] **Step 3:** Update the checklist below and `Version.MD`.

## Open points (not decided — recorded in `doc/plan/open-questions.md`, do not guess)

- Purchase approval limits / who may issue a PO above an amount (no approval flow is built).
- Valuation of free quantity; whether the batch cost should be the weighted cost including free goods.
- Over-receipt tolerance (refused for now) and whether a closed PO may be re-opened.
- Whether supplier credit period / due date and supplier payments belong to Purchase (no payment or accounts-payable is built).
- Print layout of the PO (uses the shared commercial document layout until the business supplies a format).

## Checklist

- [x] Task 1 — Migration 0150, series, permissions
- [x] Task 2 — Rules, constants, validation
- [x] Task 3 — Repositories and purchase order service
- [x] Task 4 — Goods receipt service (replaces `receiptService`)
- [x] Task 5 — Reorder service
- [x] Task 6 — Module shell, navigation, routes
- [x] Task 7 — Purchase order screens
- [x] Task 8 — Goods receipt and reorder screens
- [x] Task 9 — Docs, release notes, lint and build
