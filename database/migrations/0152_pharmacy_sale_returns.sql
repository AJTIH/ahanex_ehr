-- 0152_pharmacy_sale_returns.sql
-- Purchase & Pharmacy, Slice 4 (plan: doc/plan/plan-pharmacy-slice4-module-and-sale-return.md, Task 1; design: doc/plan/design-purchase-pharmacy-modules.md).
-- This file has never run on MySQL before the copy trial: it is applied first on a copy of the real data, following the runbook
--          doc/plan/runbook-pharmacy-slice4-migration.md (written in Task 8), and only then on production once the owner has seen the result.
-- What/why: a customer brings medicines back after a sale. A sale return is one new append-only document in the Pharmacy module: stock goes back
--           into the store the sale drew from, GST is reversed (CGST + SGST only: a pharmacy sale carries no IGST), the document is numbered as a
--           credit note and the money is refunded now or left due. It is posted in one step: no status, no edit and no delete; a mistake is
--           corrected with a new document. The stock effect is written by stockService in the same transaction (stock_ledger movement SALE_RETURN,
--           which 0096 already added, with the new source PHARMACY_SALE_RETURN). The quantity already returned of a sale line is derived (the
--           sum over the return lines of that sale line), never stored on the sale line.
--   pharmacy_sale_returns       one return: return_no (SALE_CREDIT_NOTE series "CN"), the sale it returns against (sale_id), the sale's store
--                               (department_id, copied from pharmacy_sales.department_id by the service, never typed), return_date, the reason,
--                               taxable / CGST / SGST totals, round_off and total_amount (the credit note value), request_id (a double click makes
--                               one return). Unique (campus_id, return_no) and (campus_id, request_id).
--                               total_amount = taxable + CGST + SGST + round_off, |round_off| <= 0.50 (the document is rounded to the rupee).
--   pharmacy_sale_return_lines  one batch brought back: the sale line it comes from, item, batch, quantity (> 0), taxable / CGST / SGST, line total
--                               (line_total = taxable + CGST + SGST). The credit of a line is the sale line's taxable amount and tax pro-rated by
--                               quantity (cumulative per sale line, so a full return equals the line to the paisa).
--   pharmacy_refunds            + return_id (nullable, FK pharmacy_sale_returns): set when the money was given back at the moment of the return
--                               ("refund now"). Existing refunds keep NULL (they belong to cancelled sales, as before).
--   stock_ledger                source_type gets the value PHARMACY_SALE_RETURN; every existing value is kept, in its old place.
--   rights                      PHARM.RETURN.ACCESS / VIEW / ADD / PRINT granted to SUPER_ADMIN and ADMIN only (as the purchase returns). Making a
--                               refund at the same time still needs PHARM.REFUND.ADD. The same codes are in src/constants/permission-catalogue.js.
--   PHARM.ACCESS                becomes the gate of the Pharmacy module: every role that holds any other PHARM.* right and not PHARM.ACCESS is
--                               given it (INSERT IGNORE, so running the grant again changes nothing).
-- Existing rows: none are changed; both return tables are new, the new column and enum value change no existing row. Series SALE_CREDIT_NOTE needs
--          no row here (the prefix comes from database/seeds/numbering-prefixes.js; document_sequences rows are made on first issue).
-- No refusal guards: nothing is converted. A failure part-way leaves the statements run so far: restore the backup and run it again
--          (doc/plan/runbook-pharmacy-slice4-migration.md).
-- Tables: pharmacy_sale_returns, pharmacy_sale_return_lines (create); pharmacy_refunds, stock_ledger (alter); permissions, role_permissions (insert rows)

-- 1. Sale returns.
CREATE TABLE pharmacy_sale_returns (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id       BIGINT UNSIGNED NOT NULL,
  department_id   BIGINT UNSIGNED NOT NULL,                    -- the sale's store: the stock goes back here (copied by the service)
  sale_id         BIGINT UNSIGNED NOT NULL,                    -- the sale this return is against
  return_no       VARCHAR(20)     NOT NULL,                    -- SALE_CREDIT_NOTE series
  return_date     DATE            NOT NULL,
  reason          VARCHAR(250)    NOT NULL,
  taxable_total   DECIMAL(10,2)   NOT NULL DEFAULT 0,
  cgst_total      DECIMAL(10,2)   NOT NULL DEFAULT 0,
  sgst_total      DECIMAL(10,2)   NOT NULL DEFAULT 0,
  round_off       DECIMAL(10,2)   NOT NULL DEFAULT 0,          -- signed: the total is rounded to the nearest rupee
  total_amount    DECIMAL(10,2)   NOT NULL DEFAULT 0,          -- the credit note value
  request_id      CHAR(36)        NULL,                        -- the screen's one-time request key: a replay finds the return already made
  created_at      DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by      BIGINT UNSIGNED NOT NULL,
  CONSTRAINT uk_pharmacy_sale_returns_no UNIQUE (campus_id, return_no),
  CONSTRAINT uk_pharmacy_sale_returns_request UNIQUE (campus_id, request_id),
  CONSTRAINT fk_pharmacy_sale_returns_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_pharmacy_sale_returns_departments FOREIGN KEY (department_id) REFERENCES departments (id),
  CONSTRAINT fk_pharmacy_sale_returns_sales FOREIGN KEY (sale_id) REFERENCES pharmacy_sales (id),
  CONSTRAINT fk_pharmacy_sale_returns_users FOREIGN KEY (created_by) REFERENCES users (id),
  CONSTRAINT chk_pharmacy_sale_returns_amounts CHECK (
    taxable_total >= 0 AND cgst_total >= 0 AND sgst_total >= 0
    AND total_amount >= 0 AND round_off >= -0.50 AND round_off <= 0.50
    AND total_amount = taxable_total + cgst_total + sgst_total + round_off),
  INDEX idx_pharmacy_sale_returns_date (campus_id, return_date),
  INDEX idx_pharmacy_sale_returns_sale (sale_id),
  INDEX idx_pharmacy_sale_returns_department (department_id, return_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 2. Sale return lines.
CREATE TABLE pharmacy_sale_return_lines (
  id             BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT PRIMARY KEY,
  return_id      BIGINT UNSIGNED   NOT NULL,
  line_no        SMALLINT UNSIGNED NOT NULL,
  sale_line_id   BIGINT UNSIGNED   NOT NULL,                  -- the sale line this comes from
  item_id        BIGINT UNSIGNED   NOT NULL,
  batch_id       BIGINT UNSIGNED   NOT NULL,
  quantity       INT UNSIGNED      NOT NULL,                  -- units brought back (stock in)
  taxable_amount DECIMAL(10,2)     NOT NULL,
  cgst_amount    DECIMAL(10,2)     NOT NULL DEFAULT 0,
  sgst_amount    DECIMAL(10,2)     NOT NULL DEFAULT 0,
  line_total     DECIMAL(10,2)     NOT NULL,
  CONSTRAINT uk_pharmacy_sale_return_lines_no UNIQUE (return_id, line_no),
  CONSTRAINT fk_pharmacy_sale_return_lines_returns FOREIGN KEY (return_id) REFERENCES pharmacy_sale_returns (id),
  CONSTRAINT fk_pharmacy_sale_return_lines_sale_lines FOREIGN KEY (sale_line_id) REFERENCES pharmacy_sale_lines (id),
  CONSTRAINT fk_pharmacy_sale_return_lines_items FOREIGN KEY (item_id) REFERENCES items (id),
  CONSTRAINT fk_pharmacy_sale_return_lines_batches FOREIGN KEY (batch_id) REFERENCES stock_batches (id),
  CONSTRAINT chk_pharmacy_sale_return_lines_quantity CHECK (quantity > 0),
  CONSTRAINT chk_pharmacy_sale_return_lines_amounts CHECK (
    taxable_amount >= 0 AND cgst_amount >= 0 AND sgst_amount >= 0 AND line_total >= 0
    AND line_total = taxable_amount + cgst_amount + sgst_amount),
  INDEX idx_pharmacy_sale_return_lines_sale_line (sale_line_id),
  INDEX idx_pharmacy_sale_return_lines_item (item_id),
  INDEX idx_pharmacy_sale_return_lines_batch (batch_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 3. Refunds: the return a "refund now" belongs to (NULL for every existing refund and for a later refund of a sale).
ALTER TABLE pharmacy_refunds
  ADD COLUMN return_id BIGINT UNSIGNED NULL AFTER sale_id,
  ADD INDEX idx_pharmacy_refunds_return (return_id),
  ADD CONSTRAINT fk_pharmacy_refunds_returns FOREIGN KEY (return_id) REFERENCES pharmacy_sale_returns (id);

-- 4. Stock ledger: the new source. Every old ENUM value is kept, in its old place (as 0147 wrote it).
ALTER TABLE stock_ledger
  MODIFY source_type ENUM('PURCHASE_RECEIPT','ADJUSTMENT','PHARMACY_SALE','IP_MEDICINE',
                          'STOCK_TRANSFER','PURCHASE_RETURN','PHARMACY_SALE_RETURN') NOT NULL;

-- 5. Rights: sale returns. Same codes as src/constants/permission-catalogue.js.
INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('PHARM.RETURN.ACCESS', 'PHARM', 'Open the Pharmacy sale returns pages'),
  ('PHARM.RETURN.VIEW',   'PHARM', 'View pharmacy sale returns'),
  ('PHARM.RETURN.ADD',    'PHARM', 'Take medicines back against a pharmacy sale (makes a credit note)'),
  ('PHARM.RETURN.PRINT',  'PHARM', 'Print a pharmacy sale credit note');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('PHARM.RETURN.ACCESS', 'PHARM.RETURN.VIEW', 'PHARM.RETURN.ADD', 'PHARM.RETURN.PRINT')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');

-- 5b. Descriptions: PHARM.ACCESS is now the module gate; PHARM.REFUND.ADD also covers the money given back with a sale return. The same texts are in
--     src/constants/permission-catalogue.js.
UPDATE permissions SET description = 'Open the Pharmacy module' WHERE code = 'PHARM.ACCESS';
UPDATE permissions SET description = 'Give money back for a cancelled pharmacy sale or a sale return' WHERE code = 'PHARM.REFUND.ADD';

-- 6. PHARM.ACCESS becomes the Pharmacy module gate: any role holding another PHARM.* right gets it (already-held and repeated grants are ignored).
INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT DISTINCT rp.role_id, np.id
  FROM role_permissions rp
  JOIN permissions op ON op.id = rp.permission_id
  JOIN permissions np ON np.code = 'PHARM.ACCESS'
 WHERE op.code LIKE 'PHARM.%';
