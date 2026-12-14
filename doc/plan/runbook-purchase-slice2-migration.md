# Runbook: Purchase & Pharmacy Slice 2 migration (Purchase module)

For the administrator. Covers migration 0150 (`0150_purchase_orders_and_goods_receipts.sql`: purchase orders, goods receipts against a PO, the Purchase rights and the PO / GRN number series). Slice 1 (0146 to 0148) must already be applied and verified (`runbook-purchase-slice1-cutover.md`).

**Do NOT apply this to the real `chams` database until the owner says so.** Try it on a COPY first. Migration 0149 (drop `stock_batches.qty_on_hand`) stays held in `database/ops/pending/` and is not part of this release.

## Read first

- **0150 ships WITH the receipt rewrite.** Deploy the new code in the same release as the migration. The old `receiptService` is gone, and the old receipt screen (`src/features/inventory/components/receipt-screen.jsx`, `pages/receipts-page.js`) has been removed; `/clinic/inventory/receipts` redirects to `/purchase/receipts`. Old code run against the migrated database breaks (the receipt tables get new NOT NULL columns such as `department_id`, `taxable_amount`, `line_total`).
- **Every campus that has receipts needs a Main store.** 0150 refuses, before changing anything, when a campus has receipts but no Main store (Slice 1 creates one). Fix the departments and run again; nothing needs restoring.
- **State codes.** The clinic (Settings, campus) and every supplier need a state code (`state_code`) before a PO or GRN can be saved. Without it the save is refused with "missing state" (CGST/SGST or IGST cannot be decided). Fill these in before users start.
- The Purchase store map entry (Settings, Store map) must point at the receiving store, otherwise a PO cannot name its store.

## Steps

1. **Back up the database.** Keep the backup until step 8 is done.
2. **Restore the backup into a separate database** and point a `.env` at it. Never try it first on production.
3. **Run `npm run db:migrate` on the copy.** It applies 0150 only (0149 is not in `database/migrations/`).
4. **If the migration stops:**
   - **"Migration 0150 refused: it was already partly applied"** (`purchase_orders` or a new purchase receipt column already exists): the file ran before. Restore the backup and start again from step 2. Do not re-run it on this database.
   - **"Migration 0150 refused: N campus with purchase receipts has no single Main store"** (a campus with receipts has no active MAIN department with `is_store = 1`, or more than one): nothing was changed. Fix the store map: create or activate the Main store (and map it) so the campus has exactly one, then run `npm run db:migrate` again. Do not restore.
   - **"Migration 0150 refused: N purchase receipt line has a negative line amount"**: nothing was changed. Correct that receipt line, then run `npm run db:migrate` again. Do not restore.
   - **Any other SQL error:** the file stopped part-way (each DDL statement commits on its own). Do not run it again. Restore the backup, fix the cause, and start from step 2.
5. **Run `database/ops/verify-purchase-receipts.sql`** on the copy, in the MySQL client, STRAIGHT AFTER the migration and BEFORE anyone saves a PO or a goods receipt with the new code.
6. **Expect zero rows from every check.** Each row names its check in `check_name`:
   - `chk_receipt_without_store`: a receipt with no store, a missing or non-store department, or a store in another campus.
   - `chk_receipt_lines_differ_from_total`: an old receipt whose total was not the sum of its lines (a hand fix or an old bug); look at it.
   - `chk_receipt_not_direct`, `chk_receipt_migrated_money`, `chk_receipt_line_migrated_money`: every existing receipt must be DIRECT with no PO, no tax, no discount and no round-off. **`chk_receipt_not_direct` is only valid right after the migration**; once users save a receipt against a PO it gives false rows.
   - `chk_purchase_rights`: SUPER_ADMIN and ADMIN must hold all fourteen PUR rights.
   - `chk_receipt_right_not_copied`: a role that held an INV.RECEIPT right must hold the matching PUR.GRN right and PUR.ACCESS.
   Any row is a problem: fix or restore, and run again.
7. **Smoke-check on the copy (by a person, not automated here):** open Purchase, create and issue a PO, receive it with a goods receipt, check the stock and the PO status; try a direct PO and a reorder PO.
8. **Repeat steps 1, 3, 5 and 6 on production** only when the owner says so, deploying the new code in the same release. Run check 3 (`chk_receipt_not_direct`) straight after the migration.
9. **After go-live:** give users the Purchase rights (PUR.*) in the role editor; a user who held the INV.RECEIPT rights received the matching PUR.GRN rights automatically.

## Behaviour to tell users

- The old receipt screen total showed no GST; it is replaced by the Purchase goods receipt, which splits GST into CGST and SGST (same state) or IGST (other state).
- Free quantity adds stock but is not billed.
- Totals are rounded to the rupee; the round-off is shown on the document.
- A user with only the PO edit right may open a draft's edit form.
- The same item and batch twice in one goods receipt is refused, even when the two rows belong to two PO lines.

## Known limits (see `doc/plan/open-questions.md`)

- A reorder PO does not re-check the shortfall when it is created: two people on two forms can draft the same shortfall.
- Reorder on-hand counts expired batches.
- The reorder list is capped at 500 rows.
- The PO view has no "Receive" shortcut (a follow-up); receive from Purchase, Goods receipts.

## Tests added (written, NOT run)

Run only when you decide to:

- Unit and component, `npm test`: `src/features/purchase/test/` (`goods-receipt-service`, `grn-form-rules`, `grn-screen`, `po-screen`, `purchase-order-service`, `purchase-rules`, `purchase-validation`, `reorder-groups`, `reorder-screen`, `reorder-service`), `src/constants/test/purchase-module.test.js`, `src/constants/test/purchase-permissions.test.js`, and the changed `src/features/inventory/test/stock-service.test.js`.
- Integration, `npm run test:integration` (MySQL, throwaway `chams_test`): `src/features/purchase/integration/` (`goods-receipt`, `purchase-order`, `purchase-schema`, `reorder`).
- End to end, `npm run test:e2e`: `e2e/purchase-order.spec.js`, `e2e/purchase-grn.spec.js`, `e2e/purchase-reorder.spec.js`.
