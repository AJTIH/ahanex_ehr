-- 0150_purchase_orders_and_goods_receipts.sql
-- Purchase & Pharmacy, Slice 2 (plan: doc/plan/plan-purchase-slice2-purchase.md, Task 1; design: doc/plan/design-purchase-pharmacy-modules.md).
-- What/why: a new Purchase module. A purchase order (PO) is a promise to buy from a supplier into one store (no stock effect); a goods receipt
--           (GRN) is the stock event, against a PO or direct. GST is worked out on the server: CGST + SGST when the supplier and the clinic are in
--           the same state (suppliers.state_code / campuses.state_code, 0148), IGST otherwise. The receipt tables of 0094 are extended IN PLACE
--           (not renamed: the ledger source_type PURCHASE_RECEIPT, reports and queries keep working); the screens call them "Goods receipt (GRN)".
--   purchase_orders           one PO: po_no (GOODS_RECEIPT stays the receipt series; the new PURCHASE_ORDER series "PO" is issued when the PO is
--                             CREATED, so a draft already has its number), po_type REGULAR / DIRECT / REORDER, supplier, receiving store
--                             (department_id), dates, status DRAFT / ISSUED / PARTLY_RECEIVED / CLOSED / CANCELLED, supply_type INTRA / INTER,
--                             the money totals, who issued / closed / cancelled it and why, request_id (a double click makes one PO).
--                             Unique (campus_id, po_no) and (campus_id, request_id). total_amount = taxable + CGST + SGST + IGST + round_off.
--   purchase_order_lines      one item ordered: ordered and received quantity (received <= ordered: over-receipt is refused), rate, discount %,
--                             GST %, taxable / CGST / SGST / IGST / line total. line_total = taxable + CGST + SGST + IGST.
--   purchase_receipts         + receipt_type PO / DIRECT, po_id (FK purchase_orders; set exactly when receipt_type = PO), department_id (FK
--                             departments: the store received into, NOT NULL after the backfill), supply_type, request_id (unique per campus),
--                             discount_total, taxable_total, cgst_total, sgst_total, igst_total, round_off. total_amount stays the payable total.
--   purchase_receipt_lines    + po_line_id (FK purchase_order_lines), free_quantity (stock in = quantity + free_quantity; not billed), discount %,
--                             hsn_code, taxable_amount, cgst_amount, sgst_amount, igst_amount, line_total.
--   rights                    PUR.ACCESS (module gate), PUR.PO.* (ACCESS / VIEW / ADD / EDIT / CANCEL.ADD / CLOSE.ADD / PRINT), PUR.REORDER.*
--                             (ACCESS / ADD), PUR.GRN.* (ACCESS / VIEW / ADD / PRINT); granted to SUPER_ADMIN and ADMIN. Every role holding an
--                             INV.RECEIPT right also gets PUR.ACCESS and the matching PUR.GRN right (ACCESS -> ACCESS, VIEW -> VIEW, ADD -> ADD).
--                             INV.RECEIPT.* stay. The same codes are in src/constants/permission-catalogue.js (a unit test compares them).
-- Existing rows: every existing receipt was received into the central store, so it becomes receipt_type DIRECT in its campus's Main store
--          (departments.code = 'MAIN' AND is_store = 1 AND is_active = 1, made by 0146), supply_type INTRA, no discount, no tax, no round-off:
--          taxable_total = total_amount. Every existing line gets taxable_amount = line_total = line_amount and zero tax (the old receipt never
--          charged GST; the gst_rate typed on the line is kept as it is).
-- Refusal (before anything is changed): (1) if this file was already partly applied (purchase_orders / purchase_order_lines exists or a new
--          purchase_receipts / purchase_receipt_lines column exists): restore the backup and run it again; (2) if a campus that holds purchase
--          receipts has not exactly one active Main store (which store received the old stock cannot be guessed); (3) if a receipt line has a
--          negative line_amount (the new checks would refuse it half-way). database/migrate.js sends a whole file as one multi-statement string
--          and the server does not allow SIGNAL there, so an invalid SET of the session sql_mode is the error raised (same device as 0085, 0146
--          and 0147); the texts have no comma on purpose (sql_mode is a comma list) and stay under 190 characters.
-- No rollback inside the file: a failure AFTER step 1 (any SQL error) leaves it half applied: restore the backup (runbook-purchase-slice2-migration.md).
-- Tables: purchase_orders, purchase_order_lines (create); purchase_receipts, purchase_receipt_lines (alter / backfill);
--         permissions, role_permissions (insert rows)
-- Not applied until the owner has seen it, and first on a copy of the real data (plan, Global Constraints).

-- 1a. Refuse if this file was already partly applied (DDL commits one statement at a time).
SET @pur_0150_done = (
  SELECT (SELECT COUNT(*) FROM information_schema.TABLES
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('purchase_orders', 'purchase_order_lines'))
       + (SELECT COUNT(*) FROM information_schema.COLUMNS
           WHERE TABLE_SCHEMA = DATABASE()
             AND ((TABLE_NAME = 'purchase_receipts' AND COLUMN_NAME IN ('receipt_type', 'po_id', 'department_id', 'request_id', 'taxable_total'))
               OR (TABLE_NAME = 'purchase_receipt_lines' AND COLUMN_NAME IN ('po_line_id', 'free_quantity', 'taxable_amount', 'line_total')))));
SET SESSION sql_mode = IF(@pur_0150_done > 0,
  'Migration 0150 refused: it was already partly applied (purchase_orders or a new purchase receipt column exists). Restore the backup and run it again. Nothing was changed.',
  @@SESSION.sql_mode);

-- 1b. Refuse if a campus that holds purchase receipts has no active Main store or more than one (same "active" rule as 0146 / 0147).
SET @pur_0150_no_main = (
  SELECT COUNT(*) FROM (SELECT DISTINCT campus_id FROM purchase_receipts) AS used
  WHERE (SELECT COUNT(*) FROM departments d JOIN organizations o ON o.id = d.organization_id
          WHERE o.campus_id = used.campus_id AND d.code = 'MAIN' AND d.is_store = 1 AND d.is_active = 1) <> 1);
SET SESSION sql_mode = IF(@pur_0150_no_main > 0,
  CONCAT('Migration 0150 refused: ', @pur_0150_no_main, ' campus with purchase receipts has no single Main store (one active MAIN department with is_store = 1). Fix it and run again. Nothing was changed.'),
  @@SESSION.sql_mode);

-- 1c. Refuse if a receipt line has a negative amount (the line checks added in step 5 would fail half-way through the file).
SET @pur_0150_bad_line = (SELECT COUNT(*) FROM purchase_receipt_lines WHERE line_amount < 0);
SET SESSION sql_mode = IF(@pur_0150_bad_line > 0,
  CONCAT('Migration 0150 refused: ', @pur_0150_bad_line, ' purchase receipt line has a negative line amount. Correct it and run again. Nothing was changed.'),
  @@SESSION.sql_mode);

-- 2. Purchase orders.
CREATE TABLE purchase_orders (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id       BIGINT UNSIGNED NOT NULL,
  po_no           VARCHAR(20)     NOT NULL,              -- PURCHASE_ORDER series, issued when the PO is created (a draft has one)
  po_type         ENUM('REGULAR','DIRECT','REORDER') NOT NULL,
  supplier_id     BIGINT UNSIGNED NOT NULL,
  department_id   BIGINT UNSIGNED NOT NULL,              -- the receiving store (a department with is_store = 1, checked by the service)
  po_date         DATE            NOT NULL,
  expected_date   DATE            NULL,
  status          ENUM('DRAFT','ISSUED','PARTLY_RECEIVED','CLOSED','CANCELLED') NOT NULL DEFAULT 'DRAFT',
  supply_type     ENUM('INTRA','INTER') NOT NULL,        -- INTRA = same state (CGST + SGST), INTER = other state (IGST)
  subtotal        DECIMAL(12,2)   NOT NULL DEFAULT 0,    -- quantity x rate before discount
  discount_total  DECIMAL(12,2)   NOT NULL DEFAULT 0,
  taxable_total   DECIMAL(12,2)   NOT NULL DEFAULT 0,
  cgst_total      DECIMAL(12,2)   NOT NULL DEFAULT 0,
  sgst_total      DECIMAL(12,2)   NOT NULL DEFAULT 0,
  igst_total      DECIMAL(12,2)   NOT NULL DEFAULT 0,
  round_off       DECIMAL(12,2)   NOT NULL DEFAULT 0,    -- signed: the total is rounded to the nearest rupee
  total_amount    DECIMAL(12,2)   NOT NULL DEFAULT 0,
  notes           VARCHAR(250)    NULL,
  issued_at       DATETIME(3)     NULL,
  issued_by       BIGINT UNSIGNED NULL,
  closed_at       DATETIME(3)     NULL,
  closed_by       BIGINT UNSIGNED NULL,
  close_reason    VARCHAR(250)    NULL,
  cancelled_at    DATETIME(3)     NULL,
  cancelled_by    BIGINT UNSIGNED NULL,
  cancel_reason   VARCHAR(250)    NULL,
  request_id      CHAR(36)        NULL,                  -- the screen's one-time request key: a replay finds the PO already made
  created_at      DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by      BIGINT UNSIGNED NOT NULL,
  updated_at      DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT uk_purchase_orders_no UNIQUE (campus_id, po_no),
  CONSTRAINT uk_purchase_orders_request UNIQUE (campus_id, request_id),
  CONSTRAINT fk_purchase_orders_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_purchase_orders_suppliers FOREIGN KEY (supplier_id) REFERENCES suppliers (id),
  CONSTRAINT fk_purchase_orders_departments FOREIGN KEY (department_id) REFERENCES departments (id),
  CONSTRAINT fk_purchase_orders_users FOREIGN KEY (created_by) REFERENCES users (id),
  CONSTRAINT fk_purchase_orders_issued_by FOREIGN KEY (issued_by) REFERENCES users (id),
  CONSTRAINT fk_purchase_orders_closed_by FOREIGN KEY (closed_by) REFERENCES users (id),
  CONSTRAINT fk_purchase_orders_cancelled_by FOREIGN KEY (cancelled_by) REFERENCES users (id),
  CONSTRAINT chk_purchase_orders_amounts CHECK (
    subtotal >= 0 AND discount_total >= 0 AND taxable_total >= 0 AND cgst_total >= 0 AND sgst_total >= 0 AND igst_total >= 0
    AND total_amount >= 0 AND round_off >= -0.50 AND round_off <= 0.50
    AND total_amount = taxable_total + cgst_total + sgst_total + igst_total + round_off),
  CONSTRAINT chk_purchase_orders_dates CHECK (expected_date IS NULL OR expected_date >= po_date),
  CONSTRAINT chk_purchase_orders_issued CHECK (status IN ('DRAFT','CANCELLED') OR issued_at IS NOT NULL),
  CONSTRAINT chk_purchase_orders_closed CHECK (status <> 'CLOSED' OR (closed_at IS NOT NULL AND close_reason IS NOT NULL)),
  CONSTRAINT chk_purchase_orders_cancelled CHECK (status <> 'CANCELLED' OR (cancelled_at IS NOT NULL AND cancel_reason IS NOT NULL)),
  INDEX idx_purchase_orders_date (campus_id, po_date),
  INDEX idx_purchase_orders_status (campus_id, status, po_date),
  INDEX idx_purchase_orders_supplier (supplier_id),
  INDEX idx_purchase_orders_department (department_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 3. Purchase order lines.
CREATE TABLE purchase_order_lines (
  id                 BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT PRIMARY KEY,
  po_id              BIGINT UNSIGNED   NOT NULL,
  line_no            SMALLINT UNSIGNED NOT NULL,
  item_id            BIGINT UNSIGNED   NOT NULL,
  hsn_code           VARCHAR(8)        NULL,
  ordered_quantity   INT UNSIGNED      NOT NULL,
  received_quantity  INT UNSIGNED      NOT NULL DEFAULT 0,  -- raised only by a goods receipt, in its transaction (free quantity not counted)
  unit_cost          DECIMAL(10,2)     NOT NULL,
  discount_percent   DECIMAL(5,2)      NOT NULL DEFAULT 0,
  gst_rate           DECIMAL(5,2)      NOT NULL,
  taxable_amount     DECIMAL(12,2)     NOT NULL,
  cgst_amount        DECIMAL(12,2)     NOT NULL DEFAULT 0,
  sgst_amount        DECIMAL(12,2)     NOT NULL DEFAULT 0,
  igst_amount        DECIMAL(12,2)     NOT NULL DEFAULT 0,
  line_total         DECIMAL(12,2)     NOT NULL,
  CONSTRAINT uk_purchase_order_lines_no UNIQUE (po_id, line_no),
  CONSTRAINT fk_purchase_order_lines_orders FOREIGN KEY (po_id) REFERENCES purchase_orders (id),
  CONSTRAINT fk_purchase_order_lines_items FOREIGN KEY (item_id) REFERENCES items (id),
  CONSTRAINT chk_purchase_order_lines_quantity CHECK (ordered_quantity > 0 AND received_quantity <= ordered_quantity),
  CONSTRAINT chk_purchase_order_lines_gst CHECK (gst_rate >= 0 AND gst_rate <= 100),
  CONSTRAINT chk_purchase_order_lines_discount CHECK (discount_percent >= 0 AND discount_percent <= 100),
  CONSTRAINT chk_purchase_order_lines_amounts CHECK (
    unit_cost >= 0 AND taxable_amount >= 0 AND cgst_amount >= 0 AND sgst_amount >= 0 AND igst_amount >= 0 AND line_total >= 0
    AND line_total = taxable_amount + cgst_amount + sgst_amount + igst_amount),
  INDEX idx_purchase_order_lines_item (item_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 4. purchase_receipts: the new columns (department_id empty for now; the money columns 0 for existing rows).
ALTER TABLE purchase_receipts
  ADD COLUMN receipt_type   ENUM('PO','DIRECT')   NOT NULL DEFAULT 'DIRECT' AFTER receipt_no,
  ADD COLUMN po_id          BIGINT UNSIGNED       NULL AFTER receipt_type,
  ADD COLUMN department_id  BIGINT UNSIGNED       NULL AFTER supplier_id,
  ADD COLUMN supply_type    ENUM('INTRA','INTER') NOT NULL DEFAULT 'INTRA' AFTER department_id,
  ADD COLUMN discount_total DECIMAL(12,2)         NOT NULL DEFAULT 0 AFTER receipt_date,
  ADD COLUMN taxable_total  DECIMAL(12,2)         NOT NULL DEFAULT 0 AFTER discount_total,
  ADD COLUMN cgst_total     DECIMAL(12,2)         NOT NULL DEFAULT 0 AFTER taxable_total,
  ADD COLUMN sgst_total     DECIMAL(12,2)         NOT NULL DEFAULT 0 AFTER cgst_total,
  ADD COLUMN igst_total     DECIMAL(12,2)         NOT NULL DEFAULT 0 AFTER sgst_total,
  ADD COLUMN round_off      DECIMAL(12,2)         NOT NULL DEFAULT 0 AFTER igst_total,
  ADD COLUMN request_id     CHAR(36)              NULL AFTER notes,
  ADD CONSTRAINT uk_purchase_receipts_request UNIQUE (campus_id, request_id),
  ADD CONSTRAINT fk_purchase_receipts_orders FOREIGN KEY (po_id) REFERENCES purchase_orders (id),
  ADD INDEX idx_purchase_receipts_po (po_id);

-- Every existing receipt went into the central store: its campus's Main store. No discount and no tax was charged: taxable = total.
UPDATE purchase_receipts r
  JOIN (SELECT o.campus_id, d.id AS department_id
          FROM departments d JOIN organizations o ON o.id = d.organization_id
         WHERE d.code = 'MAIN' AND d.is_store = 1 AND d.is_active = 1) AS m ON m.campus_id = r.campus_id
   SET r.department_id = m.department_id,
       r.taxable_total = r.total_amount
 WHERE r.department_id IS NULL;

ALTER TABLE purchase_receipts
  MODIFY department_id BIGINT UNSIGNED NOT NULL,
  ADD CONSTRAINT fk_purchase_receipts_departments FOREIGN KEY (department_id) REFERENCES departments (id),
  ADD INDEX idx_purchase_receipts_department (department_id, receipt_date),
  ADD CONSTRAINT chk_purchase_receipts_po_link CHECK ((receipt_type = 'PO' AND po_id IS NOT NULL) OR (receipt_type = 'DIRECT' AND po_id IS NULL)),
  ADD CONSTRAINT chk_purchase_receipts_amounts CHECK (
    discount_total >= 0 AND taxable_total >= 0 AND cgst_total >= 0 AND sgst_total >= 0 AND igst_total >= 0
    AND round_off >= -0.50 AND round_off <= 0.50
    AND total_amount = taxable_total + cgst_total + sgst_total + igst_total + round_off);

-- 5. purchase_receipt_lines: the new columns; existing lines are backfilled (taxable = line total = line_amount, no tax).
ALTER TABLE purchase_receipt_lines
  ADD COLUMN po_line_id       BIGINT UNSIGNED NULL AFTER line_no,
  ADD COLUMN hsn_code         VARCHAR(8)      NULL AFTER item_id,
  ADD COLUMN free_quantity    INT UNSIGNED    NOT NULL DEFAULT 0 AFTER quantity,
  ADD COLUMN discount_percent DECIMAL(5,2)    NOT NULL DEFAULT 0 AFTER unit_cost,
  ADD COLUMN taxable_amount   DECIMAL(12,2)   NULL AFTER line_amount,
  ADD COLUMN cgst_amount      DECIMAL(12,2)   NOT NULL DEFAULT 0 AFTER taxable_amount,
  ADD COLUMN sgst_amount      DECIMAL(12,2)   NOT NULL DEFAULT 0 AFTER cgst_amount,
  ADD COLUMN igst_amount      DECIMAL(12,2)   NOT NULL DEFAULT 0 AFTER sgst_amount,
  ADD COLUMN line_total       DECIMAL(12,2)   NULL AFTER igst_amount,
  ADD CONSTRAINT fk_purchase_receipt_lines_po_lines FOREIGN KEY (po_line_id) REFERENCES purchase_order_lines (id),
  ADD INDEX idx_purchase_receipt_lines_po_line (po_line_id);

UPDATE purchase_receipt_lines
   SET taxable_amount = line_amount,
       line_total = line_amount
 WHERE taxable_amount IS NULL OR line_total IS NULL;

ALTER TABLE purchase_receipt_lines
  MODIFY taxable_amount DECIMAL(12,2) NOT NULL,
  MODIFY line_total     DECIMAL(12,2) NOT NULL,
  ADD CONSTRAINT chk_purchase_receipt_lines_discount CHECK (discount_percent >= 0 AND discount_percent <= 100),
  ADD CONSTRAINT chk_purchase_receipt_lines_amounts CHECK (
    line_amount >= 0 AND taxable_amount >= 0 AND cgst_amount >= 0 AND sgst_amount >= 0 AND igst_amount >= 0 AND line_total >= 0
    AND line_total = taxable_amount + cgst_amount + sgst_amount + igst_amount);

-- 6. Rights: the Purchase module. Same codes as src/constants/permission-catalogue.js.
INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('PUR.ACCESS',         'MODULE', 'Open the Purchase module'),
  ('PUR.PO.ACCESS',      'PUR',    'Open the Purchase orders pages'),
  ('PUR.PO.VIEW',        'PUR',    'View purchase orders'),
  ('PUR.PO.ADD',         'PUR',    'Create and issue purchase orders (regular and direct)'),
  ('PUR.PO.EDIT',        'PUR',    'Change a draft purchase order'),
  ('PUR.PO.CANCEL.ADD',  'PUR',    'Cancel a purchase order that has received nothing (with a reason)'),
  ('PUR.PO.CLOSE.ADD',   'PUR',    'Close a partly received purchase order (with a reason)'),
  ('PUR.PO.PRINT',       'PUR',    'Print a purchase order'),
  ('PUR.REORDER.ACCESS', 'PUR',    'Open the Create PO from reorder page'),
  ('PUR.REORDER.ADD',    'PUR',    'Create draft purchase orders from the items at or below their reorder level'),
  ('PUR.GRN.ACCESS',     'PUR',    'Open the Goods receipts pages'),
  ('PUR.GRN.VIEW',       'PUR',    'View goods receipts'),
  ('PUR.GRN.ADD',        'PUR',    'Receive stock from a supplier (against a purchase order or direct)'),
  ('PUR.GRN.PRINT',      'PUR',    'Print a goods receipt');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('PUR.ACCESS', 'PUR.PO.ACCESS', 'PUR.PO.VIEW', 'PUR.PO.ADD', 'PUR.PO.EDIT', 'PUR.PO.CANCEL.ADD', 'PUR.PO.CLOSE.ADD', 'PUR.PO.PRINT',
                                 'PUR.REORDER.ACCESS', 'PUR.REORDER.ADD', 'PUR.GRN.ACCESS', 'PUR.GRN.VIEW', 'PUR.GRN.ADD', 'PUR.GRN.PRINT')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');

-- A role that receives stock today keeps doing so in the Purchase module: each INV.RECEIPT right gives the matching PUR.GRN right, and any of
-- them gives the module gate PUR.ACCESS.
INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT DISTINCT rp.role_id, np.id
  FROM role_permissions rp
  JOIN permissions op ON op.id = rp.permission_id
  JOIN permissions np ON np.code = CASE op.code
                                     WHEN 'INV.RECEIPT.ACCESS' THEN 'PUR.GRN.ACCESS'
                                     WHEN 'INV.RECEIPT.VIEW'   THEN 'PUR.GRN.VIEW'
                                     WHEN 'INV.RECEIPT.ADD'    THEN 'PUR.GRN.ADD'
                                   END
 WHERE op.code IN ('INV.RECEIPT.ACCESS', 'INV.RECEIPT.VIEW', 'INV.RECEIPT.ADD');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT DISTINCT rp.role_id, np.id
  FROM role_permissions rp
  JOIN permissions op ON op.id = rp.permission_id
  JOIN permissions np ON np.code = 'PUR.ACCESS'
 WHERE op.code IN ('INV.RECEIPT.ACCESS', 'INV.RECEIPT.VIEW', 'INV.RECEIPT.ADD');
