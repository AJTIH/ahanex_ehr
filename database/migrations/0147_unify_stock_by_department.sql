-- 0147_unify_stock_by_department.sql
-- Purchase & Pharmacy, Slice 1 (plan: doc/plan/plan-purchase-slice1-foundation.md, Task 2; design: doc/plan/design-purchase-pharmacy-modules.md).
-- What/why: stock was kept in two tiers. stock_batches.qty_on_hand was the CENTRAL store; department_stock held the stock a stockable department
--           received by "Issue stock" out of central (0117), with its own ledger (department_stock_ledger). From now on every stock location is a
--           department (0146) and department_stock (department_id, batch_id) holds ALL quantity, with ONE ledger (stock_ledger) that names the department.
--           The central store is the campus's Main store: departments.code = 'MAIN' AND is_store = 1 AND is_active = 1 (made or reused by 0146),
--           called "MAIN" below. An inactive department coded MAIN is never the Main store (0146 refuses a campus whose MAIN rows are all inactive).
--   department_stock          for every stock_batches row, MAIN's row gets the old central quantity (zero quantities included). The rows
--                             departments already had stay as they are. If MAIN already held stock of its own (a department coded MAIN that was
--                             stockable before 0146) the central quantity is ADDED to it, so nothing is lost.
--   stock_ledger              + department_id (FK departments, NOT NULL after the backfill). Every existing row moved the central quantity, so it
--                             is MAIN's. movement_type + TRANSFER_IN / TRANSFER_OUT / PURCHASE_RETURN; source_type + STOCK_TRANSFER /
--                             PURCHASE_RETURN (every old value kept; GOODS_RECEIPT is NOT added: the receipt keeps PURCHASE_RECEIPT until Slice 2).
--   department_stock_ledger   renamed department_stock_ledger_old and KEPT (not dropped). Each of its rows is copied into stock_ledger once:
--                             same campus, department, item, batch, quantity, balance_after, source_id, reason, created_at, created_by;
--                             movement_type TRANSFER_IN; source_type ADJUSTMENT (old STOCK_ADJUSTMENT: the same stock_adjustments.id). The central
--                             side of each of those issues is already in stock_ledger as an ISSUE row (now MAIN's), so after the copy the issue
--                             reads OUT of MAIN and IN to the department, as new transfers will. Per (department, batch) SUM(stock_ledger.quantity)
--                             therefore equals department_stock.qty_on_hand wherever the two old ledgers matched their quantities.
--                             The copied rows get new ids after every existing row (order them by created_at for history). balance_after is copied
--                             as it was: for a MAIN that held stock of its own the old balances count only one tier (history only).
--   pharmacy_sales            + department_id (FK departments): the store the sale drew from; existing sales are MAIN's; NOT NULL after the backfill.
--   ip_medicine_issues        + department_id (FK departments): the store the medicine was issued from; existing issues are MAIN's; NOT NULL after.
--   stock_batches.qty_on_hand stays in place and is no longer written by the code (Task 4); 0149 drops it after the cut-over checks.
-- Refusal (before anything is changed): (1) if this file was already partly applied (a department_id column above or department_stock_ledger_old
--          exists): restore the backup and run it again, so the central quantity is never added twice; (2) if a campus that holds any stock, ledger,
--          sale or IP issue row has not exactly one active MAIN store department (0146 already refuses this, for the same campuses, so this is
--          a safety net: nothing was changed - fix the departments and run npm run db:migrate again). database/migrate.js sends a whole file as one multi-statement string and
--          the server does not allow SIGNAL there, so an invalid SET of the session sql_mode is the error raised (same device as 0085 and 0146);
--          the texts have no comma on purpose.
-- Ships together with the Task 4/5 code: the old code writes stock_ledger without department_id and would fail after this file.
-- Tables: stock_ledger, department_stock, pharmacy_sales, ip_medicine_issues (alter / backfill); department_stock_ledger (rename to
--         department_stock_ledger_old; its rows copied into stock_ledger)
-- Not applied until the owner has seen it, and first on a copy of the real data (plan, Global Constraints and Task 9).

-- 1a. Refuse if this file was already partly applied (DDL commits one statement at a time; a second run would add the central quantity twice).
SET @stock_0147_done = (
  SELECT (SELECT COUNT(*) FROM information_schema.COLUMNS
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('stock_ledger', 'pharmacy_sales', 'ip_medicine_issues') AND COLUMN_NAME = 'department_id')
       + (SELECT COUNT(*) FROM information_schema.TABLES
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'department_stock_ledger_old'));
SET SESSION sql_mode = IF(@stock_0147_done > 0,
  'Migration 0147 refused: it was already partly applied (a department_id column or department_stock_ledger_old exists). Restore the backup taken before it and run it again. Nothing was changed.',
  @@SESSION.sql_mode);

-- 1b. Refuse if a campus that holds stock data has no active MAIN store department or more than one (which one would get the stock cannot be
--     guessed). Same campuses and the same "active" rule as 0146 step 1, so after a clean 0146 this never fires.
SET @stock_0147_bad = (
  SELECT COUNT(*) FROM (
           SELECT campus_id FROM stock_batches
     UNION SELECT campus_id FROM stock_ledger
     UNION SELECT campus_id FROM department_stock
     UNION SELECT campus_id FROM department_stock_ledger
     UNION SELECT campus_id FROM pharmacy_sales
     UNION SELECT campus_id FROM ip_medicine_issues
  ) AS used
  WHERE (SELECT COUNT(*) FROM departments d JOIN organizations o ON o.id = d.organization_id
          WHERE o.campus_id = used.campus_id AND d.code = 'MAIN' AND d.is_store = 1 AND d.is_active = 1) <> 1);
SET SESSION sql_mode = IF(@stock_0147_bad > 0,
  CONCAT('Migration 0147 refused: ', @stock_0147_bad, ' campus holding stock has no single Main store (one active department with code MAIN and is_store = 1). Fix the departments and run npm run db:migrate again. Nothing was changed.'),
  @@SESSION.sql_mode);

-- 2. stock_ledger: the department column (empty for now) and the new movement and source kinds. Every old ENUM value is kept, in its old place.
ALTER TABLE stock_ledger
  ADD COLUMN department_id BIGINT UNSIGNED NULL AFTER campus_id,
  MODIFY movement_type ENUM('RECEIPT','ISSUE','ADJUST_IN','ADJUST_OUT','SALE','SALE_RETURN','IP_ISSUE','IP_RETURN',
                            'TRANSFER_IN','TRANSFER_OUT','PURCHASE_RETURN') NOT NULL,
  MODIFY source_type   ENUM('PURCHASE_RECEIPT','ADJUSTMENT','PHARMACY_SALE','IP_MEDICINE',
                            'STOCK_TRANSFER','PURCHASE_RETURN') NOT NULL;

-- 3. Every existing stock_ledger row moved central stock: it is MAIN's.
UPDATE stock_ledger l
  JOIN (SELECT o.campus_id, d.id AS department_id
          FROM departments d JOIN organizations o ON o.id = d.organization_id
         WHERE d.code = 'MAIN' AND d.is_store = 1 AND d.is_active = 1) AS m ON m.campus_id = l.campus_id
   SET l.department_id = m.department_id
 WHERE l.department_id IS NULL;

-- 4. The central quantity of every batch goes to MAIN (zero included). A MAIN row that already exists (MAIN held stock of its own) keeps it and
--    the central quantity is added.
INSERT INTO department_stock (campus_id, department_id, batch_id, qty_on_hand)
SELECT campus_id, department_id, batch_id, central_qty
  FROM (SELECT b.campus_id, m.department_id, b.id AS batch_id, b.qty_on_hand AS central_qty
          FROM stock_batches b
          JOIN (SELECT o.campus_id, d.id AS department_id
                  FROM departments d JOIN organizations o ON o.id = d.organization_id
                 WHERE d.code = 'MAIN' AND d.is_store = 1 AND d.is_active = 1) AS m ON m.campus_id = b.campus_id) AS src
ON DUPLICATE KEY UPDATE qty_on_hand = qty_on_hand + central_qty;

-- 5. The old department ledger is kept under a new name, and each of its rows is copied into stock_ledger once (the NOT EXISTS guard: one
--    issue gives one TRANSFER_IN per department and batch, so the same row is never copied twice).
ALTER TABLE department_stock_ledger
  RENAME TO department_stock_ledger_old,
  COMMENT = 'Retired by 0147: rows copied into stock_ledger (TRANSFER_IN / ADJUSTMENT). Kept for reference and never written.';

INSERT INTO stock_ledger (campus_id, department_id, item_id, batch_id, movement_type, quantity, balance_after, source_type, source_id, reason, created_at, created_by)
SELECT dl.campus_id, dl.department_id, dl.item_id, dl.batch_id, 'TRANSFER_IN', dl.quantity, dl.balance_after, 'ADJUSTMENT', dl.source_id, dl.reason, dl.created_at, dl.created_by
  FROM department_stock_ledger_old dl
 WHERE NOT EXISTS (SELECT 1 FROM stock_ledger l
                    WHERE l.department_id = dl.department_id AND l.batch_id = dl.batch_id
                      AND l.movement_type = 'TRANSFER_IN' AND l.source_type = 'ADJUSTMENT' AND l.source_id = dl.source_id)
 ORDER BY dl.id;

-- 6. stock_ledger.department_id is now filled on every row: NOT NULL, foreign key, index for the per-store ledger.
ALTER TABLE stock_ledger
  MODIFY department_id BIGINT UNSIGNED NOT NULL,
  ADD INDEX idx_stock_ledger_department (department_id, created_at),
  ADD CONSTRAINT fk_stock_ledger_departments FOREIGN KEY (department_id) REFERENCES departments (id);

-- 7. pharmacy_sales: the store the sale drew from. Existing sales drew from central stock: MAIN.
ALTER TABLE pharmacy_sales ADD COLUMN department_id BIGINT UNSIGNED NULL AFTER campus_id;

UPDATE pharmacy_sales s
  JOIN (SELECT o.campus_id, d.id AS department_id
          FROM departments d JOIN organizations o ON o.id = d.organization_id
         WHERE d.code = 'MAIN' AND d.is_store = 1 AND d.is_active = 1) AS m ON m.campus_id = s.campus_id
   SET s.department_id = m.department_id
 WHERE s.department_id IS NULL;

ALTER TABLE pharmacy_sales
  MODIFY department_id BIGINT UNSIGNED NOT NULL,
  ADD INDEX idx_pharmacy_sales_department (department_id, sale_date),
  ADD CONSTRAINT fk_pharmacy_sales_departments FOREIGN KEY (department_id) REFERENCES departments (id);

-- 8. ip_medicine_issues: the store the medicine was issued from (a return goes back there). Existing issues came from central stock: MAIN.
ALTER TABLE ip_medicine_issues ADD COLUMN department_id BIGINT UNSIGNED NULL AFTER campus_id;

UPDATE ip_medicine_issues i
  JOIN (SELECT o.campus_id, d.id AS department_id
          FROM departments d JOIN organizations o ON o.id = d.organization_id
         WHERE d.code = 'MAIN' AND d.is_store = 1 AND d.is_active = 1) AS m ON m.campus_id = i.campus_id
   SET i.department_id = m.department_id
 WHERE i.department_id IS NULL;

ALTER TABLE ip_medicine_issues
  MODIFY department_id BIGINT UNSIGNED NOT NULL,
  ADD INDEX idx_ip_medicine_issues_department (department_id, issued_at),
  ADD CONSTRAINT fk_ip_medicine_issues_departments FOREIGN KEY (department_id) REFERENCES departments (id);
