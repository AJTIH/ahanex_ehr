# Design — Purchase module and Pharmacy module (stock per department, GST)

Status: **draft for approval (2026-12-12)**. **Slice 2 (Purchase: PO, direct PO, reorder PO, GRN) built 2026-12-13; migration 0150 not yet applied to any database, tests not run** (`doc/plan/runbook-purchase-slice2-migration.md`). **Slice 3 (purchase return and stock transfer) built 2026-12-13; migration 0151 not yet applied to `chams` (try on a copy first), tests written but not run** (`doc/plan/runbook-purchase-slice3-migration.md`). **Slice 4 (Pharmacy module and sale return) built 2026-12-13; migration 0152 not yet applied to any database (try on a copy first), tests written but not run** (`doc/plan/runbook-pharmacy-slice4-migration.md`).
Items marked **(my call)** were decided by the agent, not by the user — check them.

## Intent
The clinic buys, stores, moves and sells medicines and consumables, but today it only has a "Purchase receipt" (a direct goods receipt with a
supplier invoice number) and one central store. The user wants a proper **Purchase** module (replacing Purchase receipts) and a separate
**Pharmacy** module, with every stock location being a **department**, and GST handled throughout.

## Goals
1. Every stock location is a department. The Department master gets **Is store** and **Is pharmacy** switches. All stock is held per
   department and batch in one table, one ledger, one stock service.
2. A **store map** pins each module (Pharmacy, IP medicines, …) to the department(s) it takes stock from and sells/issues from.
3. Purchase module: purchase order (PO), direct PO, PO from reorder level (ROL), GRN against a PO, direct GRN, purchase return.
4. Stock transfer between any two stockable departments (store ↔ store, store ↔ department).
5. Pharmacy module (own entry in the module picker, own sidebar): sales (prescription and counter), **sale return** (partial, by line), cancel.
6. GST compliance on purchase and sale: supplier GSTIN and state, HSN, a GST-rate master, CGST+SGST (same state) or IGST (other state),
   GST on purchase return and sale return (debit / credit notes).
7. The old Purchase receipts screen is replaced; existing receipts are kept as direct GRNs.

## Non-goals
- Role-based PO (dropped by the user). PO approval workflow (not asked; add later as a new approval document kind if wanted).
- Supplier payments / accounts payable, GSTR filing, e-invoice, e-way bill. Input-tax credit is **recorded** per line, not filed.
- Changing the approved login page, or IP/OP billing rules, other than where they read stock.

## Anti-goals (a failure even if it "works")
- Stock quantity changed without a ledger row, or negative stock.
- Existing pharmacy sales, IP medicines or department-stock behaviour broken or their data lost by the migration.
- GST rates hard-coded in code (rates change; see below).

## Constraints (from CLAUDE.md)
Server-side permission + scope on every action; Controller → Service → Repository; multi-step writes in `withTransaction()`; audit row in the
same transaction; money `DECIMAL`; document numbers from `document_sequences`; append-only ledgers and no edit/delete of posted documents (correct
with return / reversal); lists paginated; shadcn UI + theme tokens; no new npm package without asking (none planned). Tests are written, not run.

## Approaches considered (decided by the user: option 1)
1. **One stock table per department — chosen.** `department_stock (department_id, batch_id, qty_on_hand)` holds all stock including the old
   "central store", which becomes a department "Main store". One ledger. One stock service for GRN, return, transfer, sale, IP issue.
   Cost: migration touches tables the pharmacy and IP code already use, so it needs integration tests.
2. Keep the central store plus department tier. Smaller migration, but every new flow (transfer, return, pharmacy store) needs code for both
   tiers. Rejected.

## Design

### Slice 1 — Foundation: departments as stores, stock unification, masters, GST
- `departments`: add `is_store`, `is_pharmacy` (a pharmacy is also a store). Replaces/absorbs `is_stockable`. A department holding stock cannot be
  switched off or deactivated (as today).
- `store_module_map`: `module_code` (PHARMACY, IP_MEDICINES, …), `department_id`, `is_default`. A user draws stock only from departments
  mapped to the module they are in; the pharmacy picker offers only departments with `is_pharmacy`.
- Stock: `stock_batches` keeps batch identity (item, batch no, expiry, cost, MRP, GST rate); the quantity lives only in `department_stock`.
  Migration creates the department **MAIN** ("Main store", is_store) per campus, moves every `stock_batches.qty_on_hand` into `department_stock`
  for it, then retires `qty_on_hand` on `stock_batches`. `stock_ledger` gains `department_id`; `department_stock_ledger` rows are folded into it
  (new movement types: TRANSFER_IN, TRANSFER_OUT, PURCHASE_RETURN; sources: GRN, PURCHASE_RETURN, STOCK_TRANSFER). Existing sale and IP code
  moves to the department-aware stock service in this slice. Verify: total stock per batch before == after.
- Masters (new or extended): `suppliers` + GSTIN, PAN, state code, drug licence no., payment terms; `items` + HSN code, default GST rate,
  reorder quantity, preferred supplier; **GST rates master** (rate %, effective from/to) — **my call: a master, not a constant**, because the
  GST slabs were revised in Sept 2025 (I believe today's medicine rates are mostly 0 / 5 / 18; please confirm with your accountant) and the
  current check "0–28" in migration 0145 would reject or mis-model newer rates; clinic GSTIN and state in campus settings.
- Reorder level: checked **per store** (my call) against that store's stock; a PO for a store receives into that store.
- Item/supplier/category masters stay in Inventory (**my call**); GST rates master and store map go under Settings.

### Slice 2 — Purchase: PO, direct PO, ROL PO, GRN, direct GRN
- `purchase_orders` + lines: supplier, receiving store, status DRAFT → ISSUED → PARTLY_RECEIVED → CLOSED / CANCELLED, ordered quantity, rate,
  discount, GST rate, totals. PO number from a new `PURCHASE_ORDER` series.
- **Direct PO** (**my call**): same document with type DIRECT — created and issued in one step (no draft stage).
- **ROL PO**: screen "Create PO from reorder" lists items at/below reorder level in a store, subtracts quantity already on open POs, suggests
  reorder quantity and preferred supplier (both editable); the chosen lines become a DRAFT PO grouped by supplier.
- `goods_receipts` + lines (the existing `purchase_receipts` renamed/extended): type PO or DIRECT; receipt into a store; supplier invoice no.
  and date (unique per supplier); per line batch, expiry, MRP, received qty, **free qty** (my call), rate, discount, HSN, GST rate, taxable
  amount, CGST / SGST or IGST; round-off; total. GRN against a PO updates received quantity and PO status; over-receipt beyond the ordered
  quantity is refused unless the tolerance setting allows it (my call: refuse). Existing receipts migrate as DIRECT GRNs.
- Intra vs inter-state: supplier state vs clinic state decides CGST+SGST vs IGST, worked out on the server.

### Slice 3 — Purchase return and stock transfer
- `purchase_returns` + lines: against a GRN (my call: must reference a GRN line), batch-wise, quantity ≤ received and ≤ on hand in that store,
  reason, GST reversed, **debit note** number from a new series. Posts a PURCHASE_RETURN ledger row.
- `stock_transfers` + lines: source department → destination department (both stockable), batch-wise, quantity ≤ on hand; **single-step and
  immediate** (my call; a request → dispatch → receive flow can come later). Two ledger rows (OUT, IN) in one transaction. No GST (internal).

### Slice 4 — Pharmacy module and sale return
- Own module in the picker with its own sidebar (Sales, Sale returns, Today's sales, Stock, Reports links), gated by `PHARM.*`; the existing
  pages move from the Inventory nav. The sale takes stock from the user's pharmacy department(s) per the store map; earliest-expiry-first stays.
- `pharmacy_sale_returns` + lines: partial return by sale line and quantity (≤ sold − already returned), reason, GST reversed per line,
  **credit note** number (existing REFUND series or a new one — builder decides), stock back to the batch in the **same pharmacy department**,
  refund recorded against the return. Whole-sale cancel stays as today.

### Permissions
New module `PUR` (PUR.PO.*, PUR.GRN.*, PUR.RETURN.*, PUR.TRANSFER.*, ACCESS/VIEW/ADD, plus cancel/close where needed) and extra `PHARM.RETURN.*`;
Super admin and Admin seeded, as in earlier migrations. Existing `INV.RECEIPT.*` rights map to GRN rights in the migration.

## Left to the builder
Exact table/column names, index choices, screen layouts (follow the master-crud pattern and the existing receipt/pharmacy screens), the migration
split into numbered files, and the test set per slice. Each slice gets its own plan and checklist before work starts.

## Open points (not decided — do not guess)
- Today's correct GST rates and any cess for medicines/consumables (accountant to confirm).
- Whether a PO needs approval before issue; whether supplier payments are wanted later.
- Whether transfers need a receiving acknowledgement; whether drug schedule (H, H1, narcotics) must be captured on the item and on the sale.
- Order of delivery: Slice 1 first (everything depends on it), then 2 → 3 → 4.
