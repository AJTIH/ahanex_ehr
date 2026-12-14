-- 0151_purchase_returns_and_stock_transfers.sql
-- Purchase & Pharmacy, Slice 3 (plan: doc/plan/plan-purchase-slice3-return-transfer.md, Task 1; design: doc/plan/design-purchase-pharmacy-modules.md).
-- What/why: two new append-only documents in the Purchase module. A purchase return sends stock back to a supplier against a goods receipt
--           (GST reversed, numbered as a debit note); a stock transfer moves stock between two stores of the campus (no GST). Both are posted
--           in one step: there is no status, no edit and no delete, a mistake is corrected with a new document. The stock effect is written by
--           stockService in the same transaction (stock_ledger movement PURCHASE_RETURN / TRANSFER_OUT / TRANSFER_IN, added by 0147).
--   purchase_returns          one return: return_no (DEBIT_NOTE series "DN"), the goods receipt it returns against (receipt_id), the receipt's
--                             supplier and store (supplier_id, department_id: copied from the receipt by the service, never typed), return_date,
--                             the supplier's own credit note number (optional), the reason, the money totals, request_id (a double click makes
--                             one return). Unique (campus_id, return_no) and (campus_id, request_id).
--                             total_amount = taxable + CGST + SGST + IGST + round_off, |round_off| <= 0.50 (same rule as the goods receipt).
--   purchase_return_lines     one batch sent back: the receipt line it comes from, item, batch, quantity, credit_quantity (the units that earn
--                             credit: free units come back first at no credit, so credit_quantity <= quantity), the rate and GST % copied from
--                             the receipt line, taxable / CGST / SGST / IGST / line total. line_total = taxable + CGST + SGST + IGST; a line is
--                             split CGST + SGST or IGST, never both.
--   stock_transfers           one transfer: transfer_no (STOCK_TRANSFER series "ST"), from and to store (different), date, optional reason,
--                             request_id. Unique (campus_id, transfer_no) and (campus_id, request_id).
--   stock_transfer_lines      one batch moved: item, batch, quantity (> 0).
--   rights                    PUR.RETURN.* and PUR.TRANSFER.* (ACCESS / VIEW / ADD / PRINT), granted to SUPER_ADMIN and ADMIN only. Roles holding
--                             the goods receipt rights are NOT given them: a return or a transfer is a different power. The same codes are in
--                             src/constants/permission-catalogue.js (a unit test compares them).
-- Existing rows: none are changed; all four tables are new. Series DEBIT_NOTE and STOCK_TRANSFER need no row here (the prefixes come from
--          database/seeds/numbering-prefixes.js; document_sequences rows are made on first issue).
-- No refusal guards: nothing is converted. A failure part-way leaves the tables made so far: restore the backup and run it again
--          (doc/plan/runbook-purchase-slice3-migration.md).
-- Tables: purchase_returns, purchase_return_lines, stock_transfers, stock_transfer_lines (create); permissions, role_permissions (insert rows)
-- Not applied until the owner has seen it, and first on a copy of the real data (plan, Global Constraints).

-- 1. Purchase returns.
CREATE TABLE purchase_returns (
  id                      BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id               BIGINT UNSIGNED NOT NULL,
  return_no               VARCHAR(20)     NOT NULL,            -- DEBIT_NOTE series
  receipt_id              BIGINT UNSIGNED NOT NULL,            -- the goods receipt this return is against
  supplier_id             BIGINT UNSIGNED NOT NULL,            -- the receipt's supplier (copied by the service)
  department_id           BIGINT UNSIGNED NOT NULL,            -- the receipt's store: the stock leaves from here (copied by the service)
  return_date             DATE            NOT NULL,
  supplier_credit_note_no VARCHAR(40)     NULL,                -- the supplier's own credit note number, if they sent one
  reason                  VARCHAR(250)    NOT NULL,
  discount_total          DECIMAL(12,2)   NOT NULL DEFAULT 0,
  taxable_total           DECIMAL(12,2)   NOT NULL DEFAULT 0,
  cgst_total              DECIMAL(12,2)   NOT NULL DEFAULT 0,
  sgst_total              DECIMAL(12,2)   NOT NULL DEFAULT 0,
  igst_total              DECIMAL(12,2)   NOT NULL DEFAULT 0,
  round_off               DECIMAL(12,2)   NOT NULL DEFAULT 0,  -- signed: the total is rounded to the nearest rupee
  total_amount            DECIMAL(12,2)   NOT NULL DEFAULT 0,  -- the debit note value
  request_id              CHAR(36)        NULL,                -- the screen's one-time request key: a replay finds the return already made
  created_at              DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by              BIGINT UNSIGNED NOT NULL,
  CONSTRAINT uk_purchase_returns_no UNIQUE (campus_id, return_no),
  CONSTRAINT uk_purchase_returns_request UNIQUE (campus_id, request_id),
  CONSTRAINT fk_purchase_returns_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_purchase_returns_receipts FOREIGN KEY (receipt_id) REFERENCES purchase_receipts (id),
  CONSTRAINT fk_purchase_returns_suppliers FOREIGN KEY (supplier_id) REFERENCES suppliers (id),
  CONSTRAINT fk_purchase_returns_departments FOREIGN KEY (department_id) REFERENCES departments (id),
  CONSTRAINT fk_purchase_returns_users FOREIGN KEY (created_by) REFERENCES users (id),
  CONSTRAINT chk_purchase_returns_amounts CHECK (
    discount_total >= 0 AND taxable_total >= 0 AND cgst_total >= 0 AND sgst_total >= 0 AND igst_total >= 0
    AND total_amount >= 0 AND round_off >= -0.50 AND round_off <= 0.50
    AND total_amount = taxable_total + cgst_total + sgst_total + igst_total + round_off),
  INDEX idx_purchase_returns_date (campus_id, return_date),
  INDEX idx_purchase_returns_receipt (receipt_id),
  INDEX idx_purchase_returns_supplier (supplier_id),
  INDEX idx_purchase_returns_department (department_id, return_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 2. Purchase return lines.
CREATE TABLE purchase_return_lines (
  id               BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT PRIMARY KEY,
  return_id        BIGINT UNSIGNED   NOT NULL,
  line_no          SMALLINT UNSIGNED NOT NULL,
  receipt_line_id  BIGINT UNSIGNED   NOT NULL,                -- the goods receipt line this comes from
  item_id          BIGINT UNSIGNED   NOT NULL,
  batch_id         BIGINT UNSIGNED   NOT NULL,
  quantity         INT UNSIGNED      NOT NULL,                -- units sent back (stock out)
  credit_quantity  INT UNSIGNED      NOT NULL,                -- of those, the units that earn credit (free units come back first at no credit)
  unit_cost        DECIMAL(10,2)     NOT NULL,                -- the receipt line's rate
  gst_rate         DECIMAL(5,2)      NOT NULL,                -- the receipt line's GST %
  taxable_amount   DECIMAL(12,2)     NOT NULL,
  cgst_amount      DECIMAL(12,2)     NOT NULL DEFAULT 0,
  sgst_amount      DECIMAL(12,2)     NOT NULL DEFAULT 0,
  igst_amount      DECIMAL(12,2)     NOT NULL DEFAULT 0,
  line_total       DECIMAL(12,2)     NOT NULL,
  CONSTRAINT uk_purchase_return_lines_no UNIQUE (return_id, line_no),
  CONSTRAINT fk_purchase_return_lines_returns FOREIGN KEY (return_id) REFERENCES purchase_returns (id),
  CONSTRAINT fk_purchase_return_lines_receipt_lines FOREIGN KEY (receipt_line_id) REFERENCES purchase_receipt_lines (id),
  CONSTRAINT fk_purchase_return_lines_items FOREIGN KEY (item_id) REFERENCES items (id),
  CONSTRAINT fk_purchase_return_lines_batches FOREIGN KEY (batch_id) REFERENCES stock_batches (id),
  CONSTRAINT chk_purchase_return_lines_quantity CHECK (quantity > 0 AND credit_quantity <= quantity),
  CONSTRAINT chk_purchase_return_lines_gst CHECK (gst_rate >= 0 AND gst_rate <= 100),
  CONSTRAINT chk_purchase_return_lines_amounts CHECK (
    unit_cost >= 0 AND taxable_amount >= 0 AND cgst_amount >= 0 AND sgst_amount >= 0 AND igst_amount >= 0 AND line_total >= 0
    AND line_total = taxable_amount + cgst_amount + sgst_amount + igst_amount),
  CONSTRAINT chk_purchase_return_lines_split CHECK (igst_amount = 0 OR (cgst_amount = 0 AND sgst_amount = 0)),
  INDEX idx_purchase_return_lines_receipt_line (receipt_line_id),
  INDEX idx_purchase_return_lines_item (item_id),
  INDEX idx_purchase_return_lines_batch (batch_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 3. Stock transfers.
CREATE TABLE stock_transfers (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id           BIGINT UNSIGNED NOT NULL,
  transfer_no         VARCHAR(20)     NOT NULL,                -- STOCK_TRANSFER series
  from_department_id  BIGINT UNSIGNED NOT NULL,                -- the store the stock leaves (a department with is_store = 1, checked by the service)
  to_department_id    BIGINT UNSIGNED NOT NULL,                -- the store the stock goes into
  transfer_date       DATE            NOT NULL,
  reason              VARCHAR(250)    NULL,
  request_id          CHAR(36)        NULL,                    -- the screen's one-time request key: a replay finds the transfer already made
  created_at          DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by          BIGINT UNSIGNED NOT NULL,
  CONSTRAINT uk_stock_transfers_no UNIQUE (campus_id, transfer_no),
  CONSTRAINT uk_stock_transfers_request UNIQUE (campus_id, request_id),
  CONSTRAINT fk_stock_transfers_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_stock_transfers_from FOREIGN KEY (from_department_id) REFERENCES departments (id),
  CONSTRAINT fk_stock_transfers_to FOREIGN KEY (to_department_id) REFERENCES departments (id),
  CONSTRAINT fk_stock_transfers_users FOREIGN KEY (created_by) REFERENCES users (id),
  CONSTRAINT chk_stock_transfers_stores CHECK (from_department_id <> to_department_id),
  INDEX idx_stock_transfers_date (campus_id, transfer_date),
  INDEX idx_stock_transfers_from (from_department_id, transfer_date),
  INDEX idx_stock_transfers_to (to_department_id, transfer_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 4. Stock transfer lines.
CREATE TABLE stock_transfer_lines (
  id           BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT PRIMARY KEY,
  transfer_id  BIGINT UNSIGNED   NOT NULL,
  line_no      SMALLINT UNSIGNED NOT NULL,
  item_id      BIGINT UNSIGNED   NOT NULL,
  batch_id     BIGINT UNSIGNED   NOT NULL,
  quantity     INT UNSIGNED      NOT NULL,
  CONSTRAINT uk_stock_transfer_lines_no UNIQUE (transfer_id, line_no),
  CONSTRAINT fk_stock_transfer_lines_transfers FOREIGN KEY (transfer_id) REFERENCES stock_transfers (id),
  CONSTRAINT fk_stock_transfer_lines_items FOREIGN KEY (item_id) REFERENCES items (id),
  CONSTRAINT fk_stock_transfer_lines_batches FOREIGN KEY (batch_id) REFERENCES stock_batches (id),
  CONSTRAINT chk_stock_transfer_lines_quantity CHECK (quantity > 0),
  INDEX idx_stock_transfer_lines_item (item_id),
  INDEX idx_stock_transfer_lines_batch (batch_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 5. Rights: purchase returns and stock transfers. Same codes as src/constants/permission-catalogue.js.
INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('PUR.RETURN.ACCESS',   'PUR', 'Open the Purchase returns pages'),
  ('PUR.RETURN.VIEW',     'PUR', 'View purchase returns'),
  ('PUR.RETURN.ADD',      'PUR', 'Return stock to a supplier against a goods receipt (makes a debit note)'),
  ('PUR.RETURN.PRINT',    'PUR', 'Print a debit note'),
  ('PUR.TRANSFER.ACCESS', 'PUR', 'Open the Stock transfers pages'),
  ('PUR.TRANSFER.VIEW',   'PUR', 'View stock transfers'),
  ('PUR.TRANSFER.ADD',    'PUR', 'Move stock from one store to another'),
  ('PUR.TRANSFER.PRINT',  'PUR', 'Print a stock transfer');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('PUR.RETURN.ACCESS', 'PUR.RETURN.VIEW', 'PUR.RETURN.ADD', 'PUR.RETURN.PRINT',
                                 'PUR.TRANSFER.ACCESS', 'PUR.TRANSFER.VIEW', 'PUR.TRANSFER.ADD', 'PUR.TRANSFER.PRINT')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
