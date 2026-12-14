-- verify-stock-unification.sql
-- Read-only checks after migrations 0146-0148 (Purchase & Pharmacy, Slice 1). SELECTs only: nothing here changes data.
-- Run it in the MySQL client against the database that was migrated (a copy of the real data first, then production).
-- Every check returns ZERO rows when healthy; each row names the check in the check_name column.
-- Checks whose name starts with warn_ are warnings, not failures (see the last check).
--
-- BEFORE running: in the SAME client session, set @cutover_at to the moment the new code went live (UTC datetime), then source this file:
--   SET @cutover_at = '2026-12-20 03:00:00.000';
-- If @cutover_at is not set, check 2 does NOT run and one row named info_check_2_skipped_no_cutover_at is returned: that is not a failure but it is
-- not a pass either. Reading the result: any other row is a problem, except warn_ rows (warnings, see the last check) and info_ rows (notices).
-- Check 1 is only valid when run straight after the migration, BEFORE users move any stock with the new code.
-- warn_ledger_sum_differs_migrated (check 7) compares, for EVERY (department, batch) pair - migrated ones included - SUM(stock_ledger.quantity) with
-- department_stock.qty_on_hand. It is a WARNING: the old ledgers may not cover the whole history (stock entered before the ledger existed, hand
-- fixes), so some rows are expected on real data. Review every row (see check 7 for how to read it); only pairs that began after the cut-over are a
-- hard check (check 2).
-- AFTER 0149 (it drops stock_batches.qty_on_hand): check 1 (chk_central_qty_not_at_main) and chk_bad_batch_quantity read that column and would
-- ERROR. Skip them (do not run those two SELECTs) once 0149 is applied; every other check still runs.
SET @cutover_at = COALESCE(@cutover_at, NULL);

SELECT 'info_check_2_skipped_no_cutover_at' AS check_name FROM DUAL WHERE @cutover_at IS NULL;

-- 1. chk_central_qty_not_at_main: right after 0147 and BEFORE any new movement, MAIN holds, for each batch, the old central quantity
--    stock_batches.qty_on_hand. ASSUMPTION: MAIN held no stock of its own before 0146 (a department coded MAIN that was stockable and had been
--    issued stock); if it did, 0147 ADDED the central quantity to it and that batch is reported here although nothing is wrong - check it by hand.
--    After any sale, issue or receipt through the new code this check is meaningless (stock_batches.qty_on_hand is no longer written):
--    run it only straight after the migration. Skipped after 0149 (the column is gone).
SELECT 'chk_central_qty_not_at_main' AS check_name, b.id AS batch_id, b.campus_id, b.qty_on_hand AS central_qty, COALESCE(ds.qty_on_hand, 0) AS main_qty
  FROM stock_batches b
  JOIN organizations o ON o.campus_id = b.campus_id
  JOIN departments m ON m.organization_id = o.id AND m.code = 'MAIN' AND m.is_store = 1 AND m.is_active = 1
  LEFT JOIN department_stock ds ON ds.department_id = m.id AND ds.batch_id = b.id
 WHERE b.qty_on_hand <> COALESCE(ds.qty_on_hand, 0);

-- 2. chk_ledger_sum_differs: per (department, batch), SUM(stock_ledger.quantity) must equal department_stock.qty_on_hand. The old ledgers did not
--    always cover the whole history, so only pairs that began AFTER the cut-over are checked: the department_stock row was created at or after
--    @cutover_at and the ledger has no row for the pair before @cutover_at. Skipped while @cutover_at is NULL.
SELECT 'chk_ledger_sum_differs' AS check_name, ds.department_id, ds.batch_id, ds.qty_on_hand,
       (SELECT COALESCE(SUM(l.quantity), 0) FROM stock_ledger l WHERE l.department_id = ds.department_id AND l.batch_id = ds.batch_id) AS ledger_sum
  FROM department_stock ds
 WHERE @cutover_at IS NOT NULL
   AND ds.created_at >= @cutover_at
   AND NOT EXISTS (SELECT 1 FROM stock_ledger l0 WHERE l0.department_id = ds.department_id AND l0.batch_id = ds.batch_id AND l0.created_at < @cutover_at)
   AND ds.qty_on_hand <> (SELECT COALESCE(SUM(l.quantity), 0) FROM stock_ledger l WHERE l.department_id = ds.department_id AND l.batch_id = ds.batch_id);

-- 3. chk_sale_without_store: a pharmacy sale whose department is empty or is not a store.
SELECT 'chk_sale_without_store' AS check_name, s.id AS record_id, s.department_id
  FROM pharmacy_sales s
  LEFT JOIN departments d ON d.id = s.department_id
 WHERE s.department_id IS NULL OR d.id IS NULL OR d.is_store = 0;

-- 3b. chk_ip_issue_without_store: an inpatient medicine issue whose department is empty or is not a store.
SELECT 'chk_ip_issue_without_store' AS check_name, i.id AS record_id, i.department_id
  FROM ip_medicine_issues i
  LEFT JOIN departments d ON d.id = i.department_id
 WHERE i.department_id IS NULL OR d.id IS NULL OR d.is_store = 0;

-- 4. chk_bad_quantity: a negative or empty quantity in department_stock or on a batch (the columns are unsigned, so this is a safety net).
SELECT 'chk_bad_quantity' AS check_name, ds.id AS record_id, ds.department_id, ds.batch_id, ds.qty_on_hand
  FROM department_stock ds
 WHERE ds.qty_on_hand IS NULL OR ds.qty_on_hand < 0;

-- Skipped after 0149 (stock_batches.qty_on_hand is gone).
SELECT 'chk_bad_batch_quantity' AS check_name, b.id AS record_id, b.campus_id, b.qty_on_hand
  FROM stock_batches b
 WHERE b.qty_on_hand IS NULL OR b.qty_on_hand < 0;

-- 4b. chk_stock_not_in_store: department_stock held by a department that is not a store, or a batch of another campus than the department's.
SELECT 'chk_stock_not_in_store' AS check_name, ds.id AS record_id, ds.department_id, ds.batch_id
  FROM department_stock ds
  JOIN departments d ON d.id = ds.department_id
 WHERE d.is_store = 0;

SELECT 'chk_stock_campus_mismatch' AS check_name, ds.id AS record_id, ds.department_id, ds.batch_id, o.campus_id AS department_campus, b.campus_id AS batch_campus
  FROM department_stock ds
  JOIN departments d ON d.id = ds.department_id
  JOIN organizations o ON o.id = d.organization_id
  JOIN stock_batches b ON b.id = ds.batch_id
 WHERE o.campus_id <> b.campus_id OR o.campus_id <> ds.campus_id;

-- 5. chk_campus_without_main / chk_campus_without_map: an active campus with no MAIN store department, or with no map row for a module.
SELECT 'chk_campus_without_main' AS check_name, c.id AS campus_id
  FROM campuses c
 WHERE c.is_active = 1
   AND NOT EXISTS (SELECT 1 FROM departments d JOIN organizations o ON o.id = d.organization_id
                    WHERE o.campus_id = c.id AND d.code = 'MAIN' AND d.is_store = 1);

SELECT 'chk_campus_without_map' AS check_name, c.id AS campus_id, m.module_code
  FROM campuses c
  JOIN (SELECT 'PHARMACY' AS module_code UNION ALL SELECT 'IP_MEDICINES' UNION ALL SELECT 'PURCHASE') m
 WHERE c.is_active = 1
   AND NOT EXISTS (SELECT 1 FROM store_module_map sm WHERE sm.campus_id = c.id AND sm.module_code = m.module_code);

-- 6. warn_map_to_inactive_or_non_store: a map row whose department is inactive or not a store. Also warned: PHARMACY mapped to a department that
--    is not a pharmacy. EXPECTED right after the migration: PHARMACY points at the Main store, which is not a pharmacy until the clinic creates
--    a Pharmacy department and re-maps it (runbook). Not a failure.
SELECT 'warn_map_to_inactive_or_non_store' AS check_name, sm.id AS record_id, sm.campus_id, sm.module_code, sm.department_id,
       d.is_active, d.is_store, d.is_pharmacy
  FROM store_module_map sm
  JOIN departments d ON d.id = sm.department_id
 WHERE d.is_active = 0 OR d.is_store = 0 OR (sm.module_code = 'PHARMACY' AND d.is_pharmacy = 0);

-- 7. warn_ledger_sum_differs_migrated: per (department, batch), over ALL pairs (migrated ones included), SUM(stock_ledger.quantity) differs from
--    department_stock.qty_on_hand (plan Global Constraint 3). A WARNING, not a failure: before 0147 the two old ledgers did not always cover the
--    whole history, so a migrated pair may differ although its quantity is right. How to read a row: difference = qty_on_hand - ledger_sum.
--    A positive difference is stock held with no ledger row behind it (typically stock that existed before the ledger did); a negative one means
--    the ledger moved more out than the store holds. Review EVERY row: compare qty_on_hand with a physical count or with stock_batches /
--    department_stock_ledger_old history. A row that check 2 also reports (a pair begun after the cut-over) is a real failure, not a history
--    gap. Rows that were already here straight after the migration and whose difference does not change later are the expected history gaps.
--    Ledger pairs with no department_stock row at all (qty_on_hand shown as 0) are included.
SELECT 'warn_ledger_sum_differs_migrated' AS check_name, x.department_id, x.batch_id, x.qty_on_hand, x.ledger_sum, CAST(x.qty_on_hand AS SIGNED) - x.ledger_sum AS difference
  FROM (SELECT ds.department_id, ds.batch_id, ds.qty_on_hand,
               (SELECT COALESCE(SUM(l.quantity), 0) FROM stock_ledger l WHERE l.department_id = ds.department_id AND l.batch_id = ds.batch_id) AS ledger_sum
          FROM department_stock ds
        UNION ALL
        SELECT l.department_id, l.batch_id, 0 AS qty_on_hand, SUM(l.quantity) AS ledger_sum
          FROM stock_ledger l
         WHERE NOT EXISTS (SELECT 1 FROM department_stock ds2 WHERE ds2.department_id = l.department_id AND ds2.batch_id = l.batch_id)
         GROUP BY l.department_id, l.batch_id) AS x
 WHERE x.qty_on_hand <> x.ledger_sum;
