-- 0146_stores_and_store_map.sql
-- Purchase & Pharmacy, Slice 1 (plan: doc/plan/plan-purchase-slice1-foundation.md, Task 1; design: doc/plan/design-purchase-pharmacy-modules.md).
-- What/why: every stock location becomes a DEPARTMENT. A department is a "store" (it may hold stock) and may also be a "pharmacy" (it dispenses).
--           The central store becomes an ordinary department called "Main store" (code MAIN), one per campus. Which store serves which module
--           (pharmacy, IP medicines, purchase) is a small map, so no screen has to hard-code "the central store".
--   departments.is_stockable  renamed to is_store (every row that was stockable stays a store)
--   departments.is_pharmacy   new switch (default off); CHECK: a pharmacy must be a store (is_pharmacy = 1 needs is_store = 1)
--   store_module_map          which department serves which module in a campus: unique (campus_id, module_code, department_id); is_default marks the
--                             store used when the module has more than one
--   campuses covered          every ACTIVE campus and every campus (active or not) that holds stock data: a row in stock_batches, stock_ledger,
--                             department_stock, department_stock_ledger, pharmacy_sales or ip_medicine_issues. These are exactly the campuses 0147
--                             needs a Main store for, so 0146 never commits and leaves 0147 to refuse half-way through the sequence.
--   Main store                one ACTIVE department per covered campus, code MAIN, name "Main store", is_store = 1. It is created in the campus's
--                             LOWEST-ID ACTIVE ORGANIZATION (organizations.campus_id, organizations.is_active = 1, MIN(id)) - check which organization
--                             that is before applying. If exactly one ACTIVE department with code MAIN already exists in an organization of the campus
--                             it is REUSED (switched to store) and nothing new is created. An inactive MAIN is never reused and never re-activated.
--   seed map rows             PHARMACY, IP_MEDICINES and PURCHASE of every campus point to its active MAIN department with is_default = 1
-- Refusal (step 1, before anything is changed) of a covered campus that (a) has no active organization and no MAIN department, or (b) has a
--          department coded MAIN but not exactly one ACTIVE one (only inactive ones - the Main store would be a department nobody can move stock
--          out of - or two or more active ones). Fix the departments as the message says and run npm run db:migrate again; inactive MAIN rows are
--          refused rather than re-activated because silently waking a department someone switched off is the less safe choice.
--          database/migrate.js sends a whole file as one multi-statement string and the server does not allow SIGNAL there, so an invalid SET of the
--          session sql_mode is the error raised (same device as 0085); the texts have no comma on purpose.
-- No partial-run guard: a failure AFTER step 1 (any SQL error) leaves the file half applied (a re-run fails at RENAME COLUMN is_stockable):
--          restore the backup (runbook-purchase-slice1-cutover.md).
-- Tables: departments (rename is_stockable -> is_store, add is_pharmacy + CHECK, insert MAIN rows), store_module_map (create + seed)
-- Not applied until the owner has seen it (npm run db:migrate).

-- 1a. Refuse if a covered campus (active or holding stock data) has neither an active organization nor a MAIN department.
SET @stores_0146_bad = (
  SELECT COUNT(*) FROM (
           SELECT id AS campus_id FROM campuses WHERE is_active = 1
     UNION SELECT campus_id FROM stock_batches
     UNION SELECT campus_id FROM stock_ledger
     UNION SELECT campus_id FROM department_stock
     UNION SELECT campus_id FROM department_stock_ledger
     UNION SELECT campus_id FROM pharmacy_sales
     UNION SELECT campus_id FROM ip_medicine_issues
  ) AS covered
  WHERE NOT EXISTS (SELECT 1 FROM organizations o WHERE o.campus_id = covered.campus_id AND o.is_active = 1)
    AND NOT EXISTS (SELECT 1 FROM departments d JOIN organizations o2 ON o2.id = d.organization_id
                     WHERE o2.campus_id = covered.campus_id AND d.code = 'MAIN'));
SET SESSION sql_mode = IF(@stores_0146_bad > 0,
  CONCAT('Migration 0146 refused: ', @stores_0146_bad, ' campus that is active or holds stock has no active organization to hold the Main store. Nothing was changed.'),
  @@SESSION.sql_mode);

-- 1b. Refuse if a covered campus has a department coded MAIN but not exactly one ACTIVE one (only inactive ones or two or more active ones).
SET @stores_0146_main_bad = (
  SELECT COUNT(*) FROM (
           SELECT id AS campus_id FROM campuses WHERE is_active = 1
     UNION SELECT campus_id FROM stock_batches
     UNION SELECT campus_id FROM stock_ledger
     UNION SELECT campus_id FROM department_stock
     UNION SELECT campus_id FROM department_stock_ledger
     UNION SELECT campus_id FROM pharmacy_sales
     UNION SELECT campus_id FROM ip_medicine_issues
  ) AS covered
  WHERE (SELECT COUNT(*) FROM departments d JOIN organizations o ON o.id = d.organization_id
          WHERE o.campus_id = covered.campus_id AND d.code = 'MAIN') > 0
    AND (SELECT COUNT(*) FROM departments d JOIN organizations o ON o.id = d.organization_id
          WHERE o.campus_id = covered.campus_id AND d.code = 'MAIN' AND d.is_active = 1) <> 1);
SET SESSION sql_mode = IF(@stores_0146_main_bad > 0,
  CONCAT('Migration 0146 refused: ', @stores_0146_main_bad, ' campus that is active or holds stock has a department coded MAIN but not exactly one active one. Activate one MAIN department or recode the others and run npm run db:migrate again. Nothing was changed.'),
  @@SESSION.sql_mode);

-- 2. departments: store and pharmacy switches.
ALTER TABLE departments RENAME COLUMN is_stockable TO is_store;
ALTER TABLE departments ADD COLUMN is_pharmacy TINYINT(1) NOT NULL DEFAULT 0 AFTER is_store;
ALTER TABLE departments ADD CONSTRAINT chk_departments_pharmacy_store CHECK (is_pharmacy = 0 OR is_store = 1);

-- 3. store_module_map.
CREATE TABLE IF NOT EXISTS store_module_map (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id      BIGINT UNSIGNED NOT NULL,
  module_code    VARCHAR(20)  NOT NULL,                -- PHARMACY, IP_MEDICINES, PURCHASE (more are added by the module that needs them)
  department_id  BIGINT UNSIGNED NOT NULL,             -- a department with is_store = 1 (checked by the service)
  is_default     TINYINT(1)   NOT NULL DEFAULT 0,
  created_at     DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by     BIGINT UNSIGNED NULL,                 -- NULL for the rows seeded by this migration
  CONSTRAINT uk_store_module_map UNIQUE (campus_id, module_code, department_id),
  CONSTRAINT fk_store_module_map_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_store_module_map_departments FOREIGN KEY (department_id) REFERENCES departments (id),
  CONSTRAINT fk_store_module_map_users FOREIGN KEY (created_by) REFERENCES users (id),
  INDEX idx_store_module_map_department (department_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 4. Main store: an existing ACTIVE MAIN department of the campus is reused (made a store); an inactive one is left exactly as it is ...
UPDATE departments d
  JOIN organizations o ON o.id = d.organization_id
   SET d.is_store = 1
 WHERE d.code = 'MAIN' AND d.is_active = 1;

-- ... otherwise one is created in the campus's lowest-id active organization, for every covered campus (active or holding stock data: the same
--     list as step 1, so every campus 0147 needs gets its Main store here). Step 1 refused a campus whose MAIN rows are all inactive.
INSERT INTO departments (organization_id, code, name, is_store, is_active)
SELECT (SELECT MIN(o.id) FROM organizations o WHERE o.campus_id = c.id AND o.is_active = 1), 'MAIN', 'Main store', 1, 1
  FROM campuses c
 WHERE c.id IN (      SELECT id FROM campuses WHERE is_active = 1
                UNION SELECT campus_id FROM stock_batches
                UNION SELECT campus_id FROM stock_ledger
                UNION SELECT campus_id FROM department_stock
                UNION SELECT campus_id FROM department_stock_ledger
                UNION SELECT campus_id FROM pharmacy_sales
                UNION SELECT campus_id FROM ip_medicine_issues)
   AND EXISTS (SELECT 1 FROM organizations o WHERE o.campus_id = c.id AND o.is_active = 1)
   AND NOT EXISTS (SELECT 1 FROM departments d JOIN organizations o2 ON o2.id = d.organization_id WHERE o2.campus_id = c.id AND d.code = 'MAIN');

-- 5. Seed the map: every campus's active MAIN serves the three modules (default).
INSERT IGNORE INTO store_module_map (campus_id, module_code, department_id, is_default)
SELECT o.campus_id, m.module_code, d.id, 1
  FROM departments d
  JOIN organizations o ON o.id = d.organization_id
  JOIN (SELECT 'PHARMACY' AS module_code UNION ALL SELECT 'IP_MEDICINES' UNION ALL SELECT 'PURCHASE') m
 WHERE d.code = 'MAIN' AND d.is_store = 1 AND d.is_active = 1;
