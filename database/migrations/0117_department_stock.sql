-- Stockable departments. A department can be marked Stockable in the Department master: it then keeps its OWN stock, separate from the central
-- store (stock_batches). Stock reaches a department by "Issue stock" from the central store with the department chosen: the central batch goes
-- down (as before) and the department's stock goes up, in one transaction, with a ledger row on each side. The department's stock is by batch, so
-- expiry, cost and MRP stay the batch's own.
--   departments.is_stockable      the switch (default off); a department that holds stock cannot be switched off or deactivated
--   department_stock              one row per department and batch: the quantity the department holds (changed only with a ledger row)
--   department_stock_ledger       append-only: every movement of a department's stock
-- Rights: INV.DEPTSTOCK.ACCESS (open the Department stock page) and INV.DEPTSTOCK.VIEW (read it). Super admin and Admin get both.
-- Tables: departments (add is_stockable); department_stock, department_stock_ledger (create); permissions, role_permissions (insert rows)

ALTER TABLE departments ADD COLUMN is_stockable TINYINT(1) NOT NULL DEFAULT 0 AFTER cost_centre;

CREATE TABLE IF NOT EXISTS department_stock (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id      BIGINT UNSIGNED NOT NULL,
  department_id  BIGINT UNSIGNED NOT NULL,
  batch_id       BIGINT UNSIGNED NOT NULL,
  qty_on_hand    INT UNSIGNED NOT NULL DEFAULT 0,     -- changed only with a department_stock_ledger row, in the same transaction
  created_at     DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at     DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT uk_department_stock UNIQUE (department_id, batch_id),
  CONSTRAINT fk_department_stock_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_department_stock_departments FOREIGN KEY (department_id) REFERENCES departments (id),
  CONSTRAINT fk_department_stock_batches FOREIGN KEY (batch_id) REFERENCES stock_batches (id),
  INDEX idx_department_stock_batch (batch_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS department_stock_ledger (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id      BIGINT UNSIGNED NOT NULL,
  department_id  BIGINT UNSIGNED NOT NULL,
  item_id        BIGINT UNSIGNED NOT NULL,
  batch_id       BIGINT UNSIGNED NOT NULL,
  movement_type  ENUM('TRANSFER_IN') NOT NULL,        -- more kinds (use, return, adjust) are added when those screens are built
  quantity       INT NOT NULL,                         -- signed: + into the department
  balance_after  INT UNSIGNED NOT NULL,                -- the department's quantity of the batch after this movement
  source_type    ENUM('STOCK_ADJUSTMENT') NOT NULL,
  source_id      BIGINT UNSIGNED NOT NULL,             -- stock_adjustments.id of the issue from the central store
  reason         VARCHAR(250) NULL,
  created_at     DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by     BIGINT UNSIGNED NOT NULL,
  CONSTRAINT fk_department_stock_ledger_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_department_stock_ledger_departments FOREIGN KEY (department_id) REFERENCES departments (id),
  CONSTRAINT fk_department_stock_ledger_items FOREIGN KEY (item_id) REFERENCES items (id),
  CONSTRAINT fk_department_stock_ledger_batches FOREIGN KEY (batch_id) REFERENCES stock_batches (id),
  CONSTRAINT fk_department_stock_ledger_users FOREIGN KEY (created_by) REFERENCES users (id),
  CONSTRAINT chk_department_stock_ledger_quantity CHECK (quantity <> 0),
  INDEX idx_department_stock_ledger_department (department_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('INV.DEPTSTOCK.ACCESS', 'INV', 'Open the Department stock page'),
  ('INV.DEPTSTOCK.VIEW',   'INV', 'View the stock held by each stockable department');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('INV.DEPTSTOCK.ACCESS', 'INV.DEPTSTOCK.VIEW')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
