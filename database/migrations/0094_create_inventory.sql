-- 0094_create_inventory.sql
-- Clinic, basic inventory (decided 2026-11-29: item master, suppliers, purchase receipt, batch-wise stock, stock ledger; one store;
-- medicines and consumables). No purchase invoices payments, GST, returns or pharmacy sales yet.
-- What/why: item_categories    short lookup list (same shape as the other clinic lookup lists)
--           suppliers          who the stock is bought from
--           items              one medicine / consumable: category, unit, reorder level, whether it has an expiry date
--           stock_batches      the stock itself, kept per item + batch number (with expiry date, cost and MRP): batch-wise, never one
--                              quantity per item. qty_on_hand is changed only together with a stock_ledger row, in one transaction.
--           purchase_receipts  stock received from a supplier (receipt number from the GOODS_RECEIPT series, the supplier's invoice number)
--           purchase_receipt_lines  one batch received
--           stock_adjustments  stock taken out or corrected by hand: ISSUE (used / given out), INCREASE and DECREASE (count corrections,
--                              damage, expiry write-off), always with a reason
--           stock_ledger       every movement of stock, append-only: what moved, which batch, the balance after, what caused it, who
--           Nothing posted is edited or deleted. Money is DECIMAL; quantities are whole units.
--           Rights: INV.CATEGORY.* / INV.ITEM.* / INV.SUPPLIER.* (Access / View / Add / Edit), INV.STOCK.* (Access / View: stock and ledger),
--           INV.RECEIPT.* (Access / View / Add), INV.ISSUE.ADD, INV.ADJUST.ADD (own rights: authorization for stock changes).
-- Tables: item_categories, suppliers, items, stock_batches, purchase_receipts, purchase_receipt_lines, stock_adjustments, stock_ledger
--         (create); permissions, role_permissions (insert rows)

CREATE TABLE item_categories (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id   BIGINT UNSIGNED NOT NULL,
  code        VARCHAR(10)  NOT NULL,
  name        VARCHAR(150) NOT NULL,
  is_active   TINYINT(1)   NOT NULL DEFAULT 1,
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NULL,
  updated_by  BIGINT UNSIGNED NULL,
  CONSTRAINT uk_item_categories_campus_code UNIQUE (campus_id, code),
  CONSTRAINT uk_item_categories_campus_name UNIQUE (campus_id, name),
  CONSTRAINT fk_item_categories_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE suppliers (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id     BIGINT UNSIGNED NOT NULL,
  code          VARCHAR(10)  NOT NULL,
  name          VARCHAR(150) NOT NULL,
  contact_name  VARCHAR(120) NULL,
  mobile_no     VARCHAR(15)  NULL,
  email         VARCHAR(150) NULL,
  address       VARCHAR(250) NULL,
  is_active     TINYINT(1)   NOT NULL DEFAULT 1,
  created_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by    BIGINT UNSIGNED NULL,
  updated_by    BIGINT UNSIGNED NULL,
  CONSTRAINT uk_suppliers_campus_code UNIQUE (campus_id, code),
  CONSTRAINT uk_suppliers_campus_name UNIQUE (campus_id, name),
  CONSTRAINT fk_suppliers_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE items (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id      BIGINT UNSIGNED NOT NULL,
  code           VARCHAR(15)  NOT NULL,
  name           VARCHAR(150) NOT NULL,
  category_id    BIGINT UNSIGNED NOT NULL,
  unit           VARCHAR(10)  NOT NULL,              -- a code of the unit list in constants/inventory-constants.js (TAB, STRIP, ML ...)
  reorder_level  INT UNSIGNED NOT NULL DEFAULT 0,    -- low-stock alert when the total on hand is at or below this (0 = no alert)
  track_expiry   TINYINT(1)   NOT NULL DEFAULT 1,    -- 1 = every batch received needs an expiry date
  is_active      TINYINT(1)   NOT NULL DEFAULT 1,
  created_at     DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at     DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by     BIGINT UNSIGNED NULL,
  updated_by     BIGINT UNSIGNED NULL,
  CONSTRAINT uk_items_campus_code UNIQUE (campus_id, code),
  CONSTRAINT uk_items_campus_name UNIQUE (campus_id, name),
  CONSTRAINT fk_items_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_items_categories FOREIGN KEY (category_id) REFERENCES item_categories (id),
  INDEX idx_items_category (category_id),
  INDEX idx_items_campus_active (campus_id, is_active, name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE stock_batches (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id    BIGINT UNSIGNED NOT NULL,
  item_id      BIGINT UNSIGNED NOT NULL,
  batch_no     VARCHAR(40)  NOT NULL,
  expiry_date  DATE         NULL,                    -- NULL only for an item that does not track expiry
  unit_cost    DECIMAL(10,2) NOT NULL,
  mrp          DECIMAL(10,2) NOT NULL,
  qty_on_hand  INT UNSIGNED NOT NULL DEFAULT 0,      -- changed only with a stock_ledger row, in the same transaction
  created_at   DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at   DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT uk_stock_batches_item_batch UNIQUE (campus_id, item_id, batch_no),
  CONSTRAINT fk_stock_batches_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_stock_batches_items FOREIGN KEY (item_id) REFERENCES items (id),
  CONSTRAINT chk_stock_batches_money CHECK (unit_cost >= 0 AND mrp >= 0),
  INDEX idx_stock_batches_item (item_id),
  INDEX idx_stock_batches_expiry (campus_id, expiry_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE purchase_receipts (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id           BIGINT UNSIGNED NOT NULL,
  receipt_no          VARCHAR(20)  NOT NULL,
  supplier_id         BIGINT UNSIGNED NOT NULL,
  supplier_invoice_no VARCHAR(40)  NOT NULL,
  invoice_date        DATE         NOT NULL,
  receipt_date        DATE         NOT NULL,
  total_amount        DECIMAL(12,2) NOT NULL,
  notes               VARCHAR(250) NULL,
  created_at          DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by          BIGINT UNSIGNED NOT NULL,
  CONSTRAINT uk_purchase_receipts_no UNIQUE (campus_id, receipt_no),
  -- the same supplier invoice cannot be received twice
  CONSTRAINT uk_purchase_receipts_invoice UNIQUE (campus_id, supplier_id, supplier_invoice_no),
  CONSTRAINT fk_purchase_receipts_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_purchase_receipts_suppliers FOREIGN KEY (supplier_id) REFERENCES suppliers (id),
  CONSTRAINT fk_purchase_receipts_users FOREIGN KEY (created_by) REFERENCES users (id),
  CONSTRAINT chk_purchase_receipts_total CHECK (total_amount >= 0),
  INDEX idx_purchase_receipts_date (campus_id, receipt_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE purchase_receipt_lines (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  receipt_id   BIGINT UNSIGNED NOT NULL,
  line_no      SMALLINT UNSIGNED NOT NULL,
  item_id      BIGINT UNSIGNED NOT NULL,
  batch_id     BIGINT UNSIGNED NOT NULL,
  quantity     INT UNSIGNED NOT NULL,
  unit_cost    DECIMAL(10,2) NOT NULL,
  mrp          DECIMAL(10,2) NOT NULL,
  expiry_date  DATE         NULL,
  line_amount  DECIMAL(12,2) NOT NULL,               -- quantity x unit_cost, worked out on the server
  CONSTRAINT uk_purchase_receipt_lines_no UNIQUE (receipt_id, line_no),
  CONSTRAINT fk_purchase_receipt_lines_receipts FOREIGN KEY (receipt_id) REFERENCES purchase_receipts (id),
  CONSTRAINT fk_purchase_receipt_lines_items FOREIGN KEY (item_id) REFERENCES items (id),
  CONSTRAINT fk_purchase_receipt_lines_batches FOREIGN KEY (batch_id) REFERENCES stock_batches (id),
  CONSTRAINT chk_purchase_receipt_lines_quantity CHECK (quantity > 0),
  INDEX idx_purchase_receipt_lines_item (item_id),
  INDEX idx_purchase_receipt_lines_batch (batch_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE stock_adjustments (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id   BIGINT UNSIGNED NOT NULL,
  item_id     BIGINT UNSIGNED NOT NULL,
  batch_id    BIGINT UNSIGNED NOT NULL,
  kind        ENUM('ISSUE','INCREASE','DECREASE') NOT NULL,
  quantity    INT UNSIGNED NOT NULL,
  reason      VARCHAR(250) NOT NULL,
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NOT NULL,
  CONSTRAINT fk_stock_adjustments_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_stock_adjustments_items FOREIGN KEY (item_id) REFERENCES items (id),
  CONSTRAINT fk_stock_adjustments_batches FOREIGN KEY (batch_id) REFERENCES stock_batches (id),
  CONSTRAINT fk_stock_adjustments_users FOREIGN KEY (created_by) REFERENCES users (id),
  CONSTRAINT chk_stock_adjustments_quantity CHECK (quantity > 0),
  INDEX idx_stock_adjustments_batch (batch_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE stock_ledger (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id      BIGINT UNSIGNED NOT NULL,
  item_id        BIGINT UNSIGNED NOT NULL,
  batch_id       BIGINT UNSIGNED NOT NULL,
  movement_type  ENUM('RECEIPT','ISSUE','ADJUST_IN','ADJUST_OUT') NOT NULL,
  quantity       INT NOT NULL,                       -- signed: + into stock, - out of stock
  balance_after  INT UNSIGNED NOT NULL,              -- the batch's quantity after this movement
  source_type    ENUM('PURCHASE_RECEIPT','ADJUSTMENT') NOT NULL,
  source_id      BIGINT UNSIGNED NOT NULL,           -- purchase_receipts.id or stock_adjustments.id (no FK: two possible tables)
  reason         VARCHAR(250) NULL,
  created_at     DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by     BIGINT UNSIGNED NOT NULL,
  CONSTRAINT fk_stock_ledger_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_stock_ledger_items FOREIGN KEY (item_id) REFERENCES items (id),
  CONSTRAINT fk_stock_ledger_batches FOREIGN KEY (batch_id) REFERENCES stock_batches (id),
  CONSTRAINT fk_stock_ledger_users FOREIGN KEY (created_by) REFERENCES users (id),
  CONSTRAINT chk_stock_ledger_quantity CHECK (quantity <> 0),
  INDEX idx_stock_ledger_item_date (campus_id, item_id, created_at),
  INDEX idx_stock_ledger_date (campus_id, created_at),
  INDEX idx_stock_ledger_batch (batch_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('INV.CATEGORY.ACCESS', 'INV', 'Open the Item categories menu'),
  ('INV.CATEGORY.VIEW',   'INV', 'View item categories'),
  ('INV.CATEGORY.ADD',    'INV', 'Create item categories'),
  ('INV.CATEGORY.EDIT',   'INV', 'Edit and deactivate item categories'),
  ('INV.ITEM.ACCESS',     'INV', 'Open the Items menu'),
  ('INV.ITEM.VIEW',       'INV', 'View items'),
  ('INV.ITEM.ADD',        'INV', 'Create items'),
  ('INV.ITEM.EDIT',       'INV', 'Edit and deactivate items'),
  ('INV.SUPPLIER.ACCESS', 'INV', 'Open the Suppliers menu'),
  ('INV.SUPPLIER.VIEW',   'INV', 'View suppliers'),
  ('INV.SUPPLIER.ADD',    'INV', 'Create suppliers'),
  ('INV.SUPPLIER.EDIT',   'INV', 'Edit and deactivate suppliers'),
  ('INV.STOCK.ACCESS',    'INV', 'Open the Stock and Stock ledger pages'),
  ('INV.STOCK.VIEW',      'INV', 'View batch-wise stock and the stock ledger'),
  ('INV.RECEIPT.ACCESS',  'INV', 'Open the Purchase receipts page'),
  ('INV.RECEIPT.VIEW',    'INV', 'View purchase receipts'),
  ('INV.RECEIPT.ADD',     'INV', 'Receive stock from a supplier'),
  ('INV.ISSUE.ADD',       'INV', 'Issue stock for use'),
  ('INV.ADJUST.ADD',      'INV', 'Adjust stock up or down with a reason (count correction, damage, expiry write-off)');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.module = 'INV'
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
