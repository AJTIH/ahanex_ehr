# Runbook: Pharmacy Slice 4 migration (Pharmacy module and sale returns)

For the administrator. Covers migration 0152 (`0152_pharmacy_sale_returns.sql`: sale returns with credit notes, the new Pharmacy module right, and the four PHARM.RETURN rights). Slices 1 to 3 (0146 to 0148, 0150, 0151) must already be applied and verified (`runbook-purchase-slice1-cutover.md`, `runbook-purchase-slice2-migration.md`, `runbook-purchase-slice3-migration.md`). Migration number 0149 is absent from the folder on purpose (pre-existing).

**Do NOT apply this to the real `chams` database until the owner says so.** The migration has never run on MySQL (only written and read by hand), so a trial on a COPY is required first.

## Read first

- **What 0152 does.**
  - Creates two tables: `pharmacy_sale_returns` (header: credit note number, sale, the sale's store, date, reason, taxable / CGST / SGST / round-off / total, request key) and `pharmacy_sale_return_lines` (sale line, item, batch, quantity, taxable / CGST / SGST / line total).
  - Adds `pharmacy_refunds.return_id` (nullable, FK to the return): set when the money was given back at the moment of the return. Existing refunds keep NULL.
  - Adds the value `PHARMACY_SALE_RETURN` to the `stock_ledger.source_type` enum; every existing value is kept.
  - Inserts four rights, `PHARM.RETURN.ACCESS / VIEW / ADD / PRINT`, for **SUPER_ADMIN and ADMIN only**. Making a refund at the same time still needs `PHARM.REFUND.ADD`.
  - Grants `PHARM.ACCESS` to every role that holds any other `PHARM.*` right and not `PHARM.ACCESS`. `PHARM.ACCESS` is now "Open the Pharmacy module" (it already gated the sales page, so existing holders keep access).
- **New number series (seed step):** `SALE_CREDIT_NOTE`, prefix "CN". The migration makes no row for it; `npm run db:seed` adds the prefix (`database/seeds/numbering-prefixes.js`) and the first number is issued on first use. The shared REFUND ("RF") series stays for cancels and patient refunds. The prefix can be changed under Numbering.
- **No data is converted and there is no refusal guard.** No existing row is changed.
- **Deploy the new code with the migration (same release).** The pharmacy sales routes move from `/clinic/pharmacy/sales[/id]` to `/pharmacy/sales[/id]`; the old URLs get a permanent redirect (`next.config.mjs`). Pharmacy is now its own module in the module picker, with its own sidebar (Sales, Sale returns).
- **Users with PHARM.* rights lose the Clinic "Pharmacy" sidebar group** (it moved into the Pharmacy module); the Clinic module no longer counts `PHARM.` rights. They find Pharmacy in the module picker. Links to Stock and Reports are not in the Pharmacy sidebar (open point); they stay under Clinic / Inventory.

## Steps

1. **Back up the database.** Keep the backup until step 9 is done.
2. **Restore the backup into a separate database** and point a `.env` at it. Never try it first on production.
3. **Run `npm run db:migrate` on the copy.** It applies 0152 only.
4. **If the migration stops:** it stops part-way with the statements run so far (each DDL statement commits on its own). Do not run it again on this database. Restore the backup, fix the cause, and start again from step 2.
5. **Run `database/ops/verify-pharmacy-returns.sql`** on the copy, in the MySQL client, straight after the migration (both tables are empty then) and again from time to time once returns are being saved.
6. **Expect zero rows from every check.** Each row names its check in `check_name`: return total against line sums, a return line that is not of its sale, a return whose store differs from the sale's, returned quantity above sold, credit above the sale line's value, a refund linked to a return of another sale, SUPER_ADMIN / ADMIN missing the four PHARM.RETURN rights, and a role with a PHARM.* right but no `PHARM.ACCESS`. Any row is a problem: fix or restore, and run again.
6b. **Count the sales that can never be returned (on the copy, and later on production before release).** A sale made before GST (migration 0145) with a whole-sale discount has lines that add up to MORE than its total (0145 backfilled each line's taxable amount before the whole-sale discount), so crediting a line would over-credit the sale. The service refuses such a sale with `SALE_NOT_RETURNABLE`. How many are there?
   ```sql
   -- candidates: no tax and a whole-sale discount (also matches 0%-GST sales made after 0145, which are fine)
   SELECT COUNT(*) FROM pharmacy_sales WHERE cgst_total = 0 AND sgst_total = 0 AND bill_discount_amount > 0 AND status = 'ACTIVE';
   -- exact: the sales the return screen will refuse (lines do not add up to the total)
   SELECT COUNT(*) FROM pharmacy_sales s WHERE s.status = 'ACTIVE'
      AND s.total_amount <> (SELECT COALESCE(SUM(l.taxable_amount + l.cgst_amount + l.sgst_amount), 0) FROM pharmacy_sale_lines l WHERE l.sale_id = s.id);
   ```
   Expect a small number. Those sales can only be cancelled (or corrected by an administrator); record the count in `doc/plan/open-questions.md`.
7. **Run `npm run db:seed`** on the copy (adds the CN prefix), deploy the new code, restart the app.
8. **Smoke test by a person (not automated here):**
   - Make a pharmacy sale; open **Pharmacy > Sale returns > New**, pick it, return part of a line (check the credit note value, the CGST / SGST split and the rupee round-off).
   - Make a second, closing return of the rest of that line (the two credits add up to the sale line to the paisa), including **Refund now** (cash or UPI; needs `PHARM.REFUND.ADD`).
   - Check the stock is back in the **sale's own store** (stock page and ledger: movement SALE_RETURN, source PHARMACY_SALE_RETURN), not the user's current department.
   - Check that **Cancel and Edit are refused** on the sale after a return ("This sale has returns. Return the rest instead.").
   - Check **Today's sales** shows the **Returned** badge and the right balance (no payment offered for returned goods), and that Refund is offered for any amount due.
   - Check the **Pharmacy sales report** is net of returns, and the cash flow and outstanding figures still agree.
   - Open and print the **credit note**.
   - Open an old `/clinic/pharmacy/sales` link: it must redirect to `/pharmacy/sales`.
   - Log in as a role with only PHARM.* rights: the picker shows Pharmacy (not Clinic).
9. **Repeat steps 1, 3, 5, 6, 7 and 8 on production** only when the owner says so, deploying the new code in the same release.
10. **After go-live:** give the PHARM.RETURN rights to the roles that need them (pharmacists); the migration gives them to SUPER_ADMIN and ADMIN only.

## Behaviour to tell users

- A return is made against one sale, by sale line and quantity, always into the store the sale drew from. The store comes from the sale and cannot be changed.
- A return is posted in one step: no draft, edit or delete. A mistake is corrected with a new document. A double click makes one document.
- Credit is the line's taxable amount plus CGST / SGST pro-rated by quantity (the bill discount is returned in proportion). Partial returns add up exactly to the sale line. A line sold before GST was recorded (migration 0145) credits no tax.
- The credit note face value is rounded to the rupee; the money (refund due, refund now, balance) uses the exact credit.
- **Refund now** is capped at what the patient has actually paid net of the credit; any rest stays as "refund due" and is refunded later with the existing Refund action.
- Once a sale has any return, **it cannot be cancelled or edited**: return the rest instead.
- Payments can be added to a sale only up to its balance net of returns.
- A return date cannot be in the future or before the sale date; a reason of at least 3 characters is required.
- Returned goods go back into the batch, as saleable stock (an expired batch stays unsellable). The prescription's "still to dispense" is not reopened.

## Known limits and open points (see `doc/plan/open-questions.md`)

- The sale document page shows "Returned (credit notes)" and "Refunded" rows for a sale with returns, and lists its refunds.
- **A sale made before GST (0145) with a whole-sale discount cannot be returned** (`SALE_NOT_RETURNABLE`, 409: "This sale was made before GST with a whole-sale discount and cannot be returned here. Cancel it or ask an administrator."). The picker shows it disabled with that reason. See step 6b for the count. The return list range is at most 366 days.
- The "Return items" link still shows for a fully returned sale (nothing is left to return).
- A sale with returns shows a balance net of credit; the sale's own "Total" is unchanged.
- Sales before migration 0145 credit no tax; a pharmacy sale cannot carry IGST.
- The new report SQL (returns rows, summary, outstanding) has not run on a live MySQL; run the report with a real return before release. The return rows are attributed to the return date; rounding can leave +-0.01 across several partial returns of one line.
- The picker lists the last 12 months of sales (200 rows); an older sale is reached by its link (`?sale=`).
- Credit note uses the shared print layout until the business supplies a format.
- Deadlocks or lock timeouts under heavy parallel use surface as an error; saving the same screen again makes one document (same request key).

## Tests added (written, NOT run)

Run only when you decide to:

- Unit and component, `npm test`: `src/features/pharmacy/test/` (`sale-return-rules`, `sale-return-validation`, `sale-return-repository`, `pharmacy-sale-return-service`, `sale-return-screen`, `sale-return-list`, plus the changed `pharmacy-service`), `src/constants/test/pharmacy-module.test.js`, `src/constants/test/pharmacy-return-permissions.test.js`, the changed `src/constants/test/` module / catalogue tests (`clinic-module`, `permission-catalogue`, `task-module`, `settings-menu`, `settings-sections`), `src/features/inventory/test/stock-sale-service.test.js` (restore reason / reference), and the changed `src/features/report/test/report-service.test.js`.
- Integration, `npm run test:integration` (MySQL, throwaway `chams_test`, which needs 0152): `src/features/pharmacy/integration/` (`pharmacy-return-schema`, `pharmacy-sale-return`), `src/features/report/integration/pharmacy-report-returns.test.js`.
- End to end, `npm run test:e2e`: `e2e/pharmacy-return.spec.js` (skips when there is no standing sale to return).
