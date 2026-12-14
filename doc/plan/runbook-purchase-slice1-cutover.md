# Runbook: Purchase & Pharmacy Slice 1 cut-over

For the administrator. Covers migrations 0146 (stores), 0147 (stock by department) and 0148 (GST and purchase masters).

1. **Back up the database.** Keep the backup until step 12 is done.
   - **Pre-check on the copy, before migrating** (step 2's copy, in the MySQL client). Both queries are read-only:

     ```sql
     -- Departments coded MAIN, in any campus: each campus that is active or holds stock needs exactly ONE active one, or none (0146 then creates it).
     SELECT o.campus_id, c.is_active AS campus_active, d.id AS department_id, d.organization_id, o.is_active AS organization_active,
            d.name, d.is_active, d.is_stockable
       FROM departments d JOIN organizations o ON o.id = d.organization_id JOIN campuses c ON c.id = o.campus_id
      WHERE d.code = 'MAIN' ORDER BY o.campus_id, d.id;

     -- Inactive campuses that hold stock data: 0146 gives each one a Main store too, so each needs an active organization (or one active MAIN).
     SELECT c.id AS campus_id, c.name,
            EXISTS (SELECT 1 FROM organizations o WHERE o.campus_id = c.id AND o.is_active = 1) AS has_active_organization
       FROM campuses c
      WHERE c.is_active = 0
        AND c.id IN (SELECT campus_id FROM stock_batches UNION SELECT campus_id FROM stock_ledger UNION SELECT campus_id FROM department_stock
                     UNION SELECT campus_id FROM department_stock_ledger UNION SELECT campus_id FROM pharmacy_sales UNION SELECT campus_id FROM ip_medicine_issues);
     ```

     Fix before migrating: a campus whose only MAIN departments are inactive (activate one, or recode them), a campus with two active MAIN
     departments (recode all but one), and an inactive campus with stock but no active organization and no MAIN. 0146 refuses all three anyway.
2. **Try it on a COPY of the real data first.** Restore the backup into a separate database and point a `.env` at it. Then run `npm run db:migrate` (this applies 0146 to 0148). Never try it first on production.
3. **If a migration stops:**
   - **A refusal message from 0146 or 0147** (`Migration 0146 refused: ...` or `Migration 0147 refused: ... has no single Main store ...`): nothing was changed by that file. Fix the departments as the message says, then run `npm run db:migrate` again. Do not restore: an applied 0146 is correct and stays recorded, and 0147 picks up from there.
   - **`Migration 0147 refused: it was already partly applied`**, or **any other SQL error inside 0146, 0147 or 0148**: the file stopped half-way (each DDL statement commits on its own, and 0146 / 0148 have no partial-run guard, so a re-run of 0146 fails at `RENAME COLUMN is_stockable`). Do not run it again. Restore the backup and start over from step 2.
4. The scratch-database integration test needs the MySQL user to have CREATE and DROP DATABASE rights. Run tests only when you decide to.
5. **Run `database/ops/verify-stock-unification.sql`** on the copy, in the MySQL client. In the same MySQL session, first run `SET @cutover_at = '<UTC date and time the new code went live>';`, then run the file. Without it check 2 is skipped and the row `info_check_2_skipped_no_cutover_at` appears (not a failure, but not a pass).
6. **Expect zero rows** (apart from `warn_` rows). Check 1 is only valid when run straight after the migration, before users move any stock with the new code; later it gives false rows.  Any row is a problem: read its `check_name`, fix or restore, and run again.
   - **`warn_ledger_sum_differs_migrated` rows are expected and must be reviewed.** They list every (store, batch) whose ledger does not add up to the quantity held, migrated history included. The old ledgers did not always cover the whole history, so a row is not automatically wrong. Read `difference` = `qty_on_hand - ledger_sum`: positive = stock held with no ledger row behind it (usually stock from before the ledger existed); negative = the ledger moved out more than the store holds. Check each row against a physical count or the old history (`department_stock_ledger_old`). Keep the list from straight after the migration: a new row later, a row whose difference changes, or a row that `chk_ledger_sum_differs` (check 2) also reports, is a real problem.
7. Rows named `warn_...` are warnings. After the migration, PHARMACY points to the Main store, which is not a pharmacy, so one `warn_map_to_inactive_or_non_store` row per campus is normal.
8. **Repeat steps 1, 5 and 6 on production**, applying the migrations there with `npm run db:migrate`; run check 1 straight after the migration, before any stock is moved with the new code. Deploy the new code in the same release as the migrations. The old code breaks after 0147.
9. **After the cut-over, set up the pharmacy.** Create a Pharmacy department (switch Is pharmacy on) and issue stock to it.
10. Open Store map and point PHARMACY to the new Pharmacy department. Until then the Store map screen lists the Main store as no longer eligible for PHARMACY.
    A department named in the store map cannot be deactivated (or have Store / Pharmacy switched off) until it is taken out of the map.
11. Use the system for a verification period. Check stock figures per store.
12. **Only then** move `database/ops/pending/0149_drop_stock_batch_quantity.sql` into `database/migrations/`, take a fresh backup, and run `npm run db:migrate`. It removes the old central quantity column.
    After 0149, skip check 1 (`chk_central_qty_not_at_main`) and `chk_bad_batch_quantity` when running `verify-stock-unification.sql`: both read the dropped column and would error. Every other check still runs.
13. Keep the table `department_stock_ledger_old`. It holds history and is not dropped.
