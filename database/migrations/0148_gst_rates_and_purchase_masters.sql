-- 0148_gst_rates_and_purchase_masters.sql
-- Purchase & Pharmacy, Slice 1 (plan: doc/plan/plan-purchase-slice1-foundation.md, Task 6; design: doc/plan/design-purchase-pharmacy-modules.md).
-- What/why: GST slabs are an accountant's decision and they change (revised in September 2025), so the rates a goods receipt line may carry
--           become MASTER DATA per campus instead of the constant list 0 / 5 / 12 / 18 / 28 in the code, and the "0-28" checks of 0145 that
--           would reject a newer slab are relaxed. The supplier, item and campus masters get the GST / purchase fields the later slices need.
--   gst_rates                 one row per campus and rate: rate DECIMAL(5,2) (0-100), effective_from, effective_to (NULL = no end), is_active.
--                             Unique (campus_id, rate). A NEW receipt line may only use a rate that is active and in force on the day; a
--                             retired rate never rejects a batch that already carries it, nor a sale of that batch (the service checks only
--                             new receipts). Seeded for EVERY campus: 0, 5, 12, 18 and 28, active from 2017-07-01 with no end, so nothing the
--                             screen allowed until now is refused. The user adds new slabs (40 ...) or retires old ones in Clinic -> Masters.
--   chk_stock_batches_gst / chk_purchase_receipt_lines_gst   relaxed from "gst_rate <= 28" to "gst_rate >= 0 AND gst_rate <= 100" (same names).
--                             pharmacy_sale_lines has no GST check (0145 added none), so there is nothing to relax there.
--   suppliers                 + gstin VARCHAR(15), pan VARCHAR(10), state_code CHAR(2), drug_licence_no VARCHAR(40), payment_terms VARCHAR(60);
--                             all NULL (the formats - GSTIN, PAN, two-digit state code equal to the GSTIN's first two digits - are checked by
--                             the service)
--   items                     + hsn_code VARCHAR(8) NULL (4, 6 or 8 digits, checked by the service), default_gst_rate DECIMAL(5,2) NULL (an
--                             active master rate when set), reorder_quantity INT UNSIGNED NOT NULL DEFAULT 0 (how much to order; 0 = not set),
--                             preferred_supplier_id NULL (FK suppliers; a supplier of the same campus, checked by the service)
--   campuses                  + gstin VARCHAR(15) NULL, state_code CHAR(2) NULL (the clinic's own GST registration; later decides CGST+SGST
--                             against IGST)
--   rights                    INV.STOREMAP.ACCESS / VIEW / EDIT (store map, Task 3) and INV.GSTRATE.ACCESS / VIEW / ADD / EDIT (this master),
--                             granted to SUPER_ADMIN and ADMIN (same as 0094 and 0117). The permission catalogue, menu and page rights: Task 7.
-- Existing rows: batches, receipt lines, sales, suppliers and items keep every value they have; the new columns are NULL (or 0).
-- Tables: gst_rates (create + seed); stock_batches, purchase_receipt_lines (checks); suppliers, items, campuses (alter);
--         permissions, role_permissions (insert rows)
-- Not applied until the owner has seen it (npm run db:migrate).

-- 1. The GST rates master.
CREATE TABLE IF NOT EXISTS gst_rates (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id       BIGINT UNSIGNED NOT NULL,
  rate            DECIMAL(5,2) NOT NULL,                -- percent; never changed once created (batches and sales keep the number)
  effective_from  DATE         NOT NULL,
  effective_to    DATE         NULL,                    -- NULL = no end date
  is_active       TINYINT(1)   NOT NULL DEFAULT 1,      -- 0 = retired: no new receipt may use it
  created_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by      BIGINT UNSIGNED NULL,                 -- NULL for the rows seeded by this migration
  updated_by      BIGINT UNSIGNED NULL,
  CONSTRAINT uk_gst_rates_campus_rate UNIQUE (campus_id, rate),
  CONSTRAINT fk_gst_rates_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT chk_gst_rates_rate CHECK (rate >= 0 AND rate <= 100),
  CONSTRAINT chk_gst_rates_dates CHECK (effective_to IS NULL OR effective_to >= effective_from)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 2. Every campus starts with the five rates the receipt screen offered until now (a second run adds nothing: unique campus + rate).
INSERT IGNORE INTO gst_rates (campus_id, rate, effective_from, effective_to, is_active)
SELECT c.id, r.rate, '2017-07-01', NULL, 1
  FROM campuses c
  JOIN (SELECT 0.00 AS rate UNION ALL SELECT 5.00 UNION ALL SELECT 12.00 UNION ALL SELECT 18.00 UNION ALL SELECT 28.00) r;

-- 3. The GST checks of 0145 allow any rate from 0 to 100 (the master decides which rates are in use).
ALTER TABLE stock_batches
  DROP CHECK chk_stock_batches_gst,
  ADD CONSTRAINT chk_stock_batches_gst CHECK (gst_rate >= 0 AND gst_rate <= 100);

ALTER TABLE purchase_receipt_lines
  DROP CHECK chk_purchase_receipt_lines_gst,
  ADD CONSTRAINT chk_purchase_receipt_lines_gst CHECK (gst_rate >= 0 AND gst_rate <= 100);

-- 4. Suppliers: GST registration, PAN, state, drug licence and payment terms.
ALTER TABLE suppliers
  ADD COLUMN gstin           VARCHAR(15) NULL AFTER address,
  ADD COLUMN pan             VARCHAR(10) NULL AFTER gstin,
  ADD COLUMN state_code      CHAR(2)     NULL AFTER pan,
  ADD COLUMN drug_licence_no VARCHAR(40) NULL AFTER state_code,
  ADD COLUMN payment_terms   VARCHAR(60) NULL AFTER drug_licence_no;

-- 5. Items: HSN code, default GST rate, reorder quantity and preferred supplier.
ALTER TABLE items
  ADD COLUMN hsn_code              VARCHAR(8)      NULL AFTER unit,
  ADD COLUMN default_gst_rate      DECIMAL(5,2)    NULL AFTER hsn_code,
  ADD COLUMN reorder_quantity      INT UNSIGNED    NOT NULL DEFAULT 0 AFTER reorder_level,
  ADD COLUMN preferred_supplier_id BIGINT UNSIGNED NULL AFTER reorder_quantity,
  ADD CONSTRAINT chk_items_default_gst CHECK (default_gst_rate IS NULL OR (default_gst_rate >= 0 AND default_gst_rate <= 100)),
  ADD CONSTRAINT fk_items_suppliers FOREIGN KEY (preferred_supplier_id) REFERENCES suppliers (id),
  ADD INDEX idx_items_preferred_supplier (preferred_supplier_id);

-- 6. The clinic's own GST registration and state.
ALTER TABLE campuses
  ADD COLUMN gstin      VARCHAR(15) NULL AFTER timezone,
  ADD COLUMN state_code CHAR(2)     NULL AFTER gstin;

-- 7. Rights: the store map (Task 3) and the GST rates master.
INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('INV.STOREMAP.ACCESS', 'INV', 'Open the Store map menu'),
  ('INV.STOREMAP.VIEW',   'INV', 'View which store serves each module'),
  ('INV.STOREMAP.EDIT',   'INV', 'Change which store serves each module'),
  ('INV.GSTRATE.ACCESS',  'INV', 'Open the GST rates menu'),
  ('INV.GSTRATE.VIEW',    'INV', 'View GST rates'),
  ('INV.GSTRATE.ADD',     'INV', 'Create GST rates'),
  ('INV.GSTRATE.EDIT',    'INV', 'Edit and deactivate GST rates');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('INV.STOREMAP.ACCESS', 'INV.STOREMAP.VIEW', 'INV.STOREMAP.EDIT',
                                 'INV.GSTRATE.ACCESS', 'INV.GSTRATE.VIEW', 'INV.GSTRATE.ADD', 'INV.GSTRATE.EDIT')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
