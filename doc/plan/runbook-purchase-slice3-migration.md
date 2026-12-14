# Runbook: Purchase & Pharmacy Slice 3 migration (purchase returns and stock transfers)

For the administrator. Covers migration 0151 (`0151_purchase_returns_and_stock_transfers.sql`: purchase returns with debit notes, stock transfers between stores, and the eight PUR.RETURN / PUR.TRANSFER rights). Slice 1 (0146 to 0148) and Slice 2 (0150) must already be applied and verified (`runbook-purchase-slice1-cutover.md`, `runbook-purchase-slice2-migration.md`).

**Do NOT apply this to the real `chams` database until the owner says so.** The migration has never been run on a real MySQL server (only written and read by hand), so a trial on a COPY is required first.

## Read first

- **0151 only adds tables and rights.** It creates `purchase_returns`, `purchase_return_lines`, `stock_transfers`, `stock_transfer_lines` and inserts permission rows. No existing row is changed, so there is no data conversion and no refusal guard.
- **Deploy the new code with the migration.** The Purchase menu now has Purchase returns and Stock transfers instead of the two "soon" entries.
- **New rights (8):** `PUR.RETURN.ACCESS / VIEW / ADD / PRINT` and `PUR.TRANSFER.ACCESS / VIEW / ADD / PRINT`. The migration grants them to **SUPER_ADMIN and ADMIN only**. Roles that hold the goods receipt rights do NOT get them: a return or a transfer is a different power. Give them to other roles in the role editor after go-live.
- **New number series (seed step):** `DEBIT_NOTE` (prefix "DN") and `STOCK_TRANSFER` (prefix "ST"). The migration makes no row for them; `npm run db:seed` adds the prefixes (`database/seeds/numbering-prefixes.js`) and the first number is issued on first use. The prefix can be changed under Numbering.

## Steps

1. **Back up the database.** Keep the backup until step 8 is done.
2. **Restore the backup into a separate database** and point a `.env` at it. Never try it first on production.
3. **Run `npm run db:migrate` on the copy.** It applies 0151 only.
4. **If the migration stops:** the file stops part-way with the tables made so far (each DDL statement commits on its own). Do not run it again on this database. Restore the backup, fix the cause, and start again from step 2. Do not re-run it to "finish" it.
5. **Run `database/ops/verify-purchase-returns.sql`** on the copy, in the MySQL client, straight after the migration (all four tables are empty then) and again from time to time once returns and transfers are being saved.
6. **Expect zero rows from every check.** Each row names its check in `check_name` (header total against line sums, a return line that is not of its receipt, a return whose supplier or store is not the receipt's, credit above the receipt line's value, transfer lines whose batch or store is in another campus, and the rights check: SUPER_ADMIN and ADMIN must hold all eight rights). Any row is a problem: fix or restore, and run again.
6b. **Measure the legacy exposure on the copy:** `SELECT COUNT(*) FROM purchase_receipt_lines WHERE gst_rate > 0 AND cgst_amount + sgst_amount + igst_amount = 0;` Such lines were backfilled by 0150 with zero tax but kept their GST rate; returns credit no tax on them (the rate counts as 0). Tell the owner the count.
7. **Run `npm run db:seed`** on the copy (adds the DN and ST prefixes), restart the app, and smoke-check by a person (not automated here): save a return against a goods receipt (check the stock fell in the receipt's store, the debit note number, the print), a partial return then the rest (credits add up to the receipt line; do this on one new receipt AND on one legacy receipt line from the step 6b count: a partial return then the closing return must both save, with 0.00 tax credited on the legacy line), and a transfer between two stores (stock moves, ledger shows OUT and IN).
8. **Repeat steps 1, 3, 5, 6 and 7 on production** only when the owner says so, deploying the new code in the same release.
9. **After go-live:** give the PUR.RETURN and PUR.TRANSFER rights to the roles that need them.

## Behaviour to tell users

- A return is made against one goods receipt, always from the store the goods were received into. The supplier and store come from the receipt and cannot be changed.
- A return or a transfer is posted in one step: there is no draft, edit or delete. A mistake is corrected with a new document.
- Free units are returned first and earn no credit; credit is worked out per receipt line over all returns so that partial returns add up exactly to the line, and GST is reversed with it (CGST + SGST or IGST as on the receipt).
- Expired stock can be returned to the supplier but cannot be transferred.
- The return date and the transfer date cannot be in the future (the screens block it); a return date cannot be before the receipt date.
- A reason is required on a return and optional on a transfer.
- A transfer has no GST and no receiving acknowledgement: the stock is in the destination store at once.

## Known limits (see `doc/plan/open-questions.md`)

- A return always comes from the receipt's store.
- Stock and ledger deadlocks or lock timeouts under heavy parallel use surface as an error; the same screen can be saved again (the same request key makes one document).
- The return picker lists the last 12 months of receipts (200 rows); an older receipt is reached through the link with its id.
- The debit note uses the shared print layout until the business supplies a format.

## Tests added (written, NOT run)

Run only when you decide to:

- Unit and component, `npm test`: `src/features/purchase/test/` (`return-rules`, `purchase-return-service`, `return-screen`, `transfer-rules`, `stock-transfer-service`, `transfer-screen`, plus the changed `purchase-validation`), `src/constants/test/purchase-module.test.js`, `src/constants/test/purchase-permissions.test.js`, and the changed `src/features/inventory/test/stock-service.test.js`.
- Integration, `npm run test:integration` (MySQL, throwaway `chams_test`): `src/features/purchase/integration/` (`return-transfer-schema`, `purchase-return`, `stock-transfer`).
- End to end, `npm run test:e2e`: `e2e/purchase-return.spec.js`, `e2e/purchase-transfer.spec.js`.
