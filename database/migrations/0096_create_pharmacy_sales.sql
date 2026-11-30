-- 0096_create_pharmacy_sales.sql
-- Clinic, pharmacy sales (decided 2026-11-29: prescription sales and counter sales; batch-wise, earliest expiry first; line and bill discounts
-- with a reason; payment at the sale and later; cancellation of the whole sale with a credit note and a refund; no GST yet).
-- What/why: pharmacy_sales          one sale. A prescription sale is for a registered patient and names the consultation (consultation_id);
--                                   a counter sale has an optional patient or a typed customer name. Sale number from the PHARMACY_SALE series.
--           pharmacy_sale_lines     what was sold: the batch it came out of (stock is batch-wise), the item and batch as they were that day
--                                   (snapshots), quantity, MRP as the rate, discount and net. prescription_id links a line to the prescription
--                                   line it dispenses, so what is still to be dispensed can be worked out.
--           pharmacy_payments       money received for a sale (cash / UPI / card), receipt number from the PAYMENT series. Append-only.
--           pharmacy_refunds        money given back for a cancelled sale. Append-only. What is still due is (paid - refunded).
--           stock_ledger            two new movements, SALE and SALE_RETURN, and a new source, PHARMACY_SALE. Stock is taken from the batch and
--                                   put back on cancellation only through the stock service, with a ledger row, in the sale's transaction.
--           A sale is never edited or deleted. Cancelling sets status CANCELLED with who, when, why and the credit note number (REFUND series).
--           Rights (module PHARM): PHARM.ACCESS (the page), PHARM.VIEW, PHARM.ADD (make a sale and read the prescriptions to dispense),
--           PHARM.DISCOUNT.ADD, PHARM.PAYMENT.ADD, PHARM.CANCEL.ADD, PHARM.REFUND.ADD. Administrators get all.
-- Tables: pharmacy_sales, pharmacy_sale_lines, pharmacy_payments, pharmacy_refunds (create); stock_ledger (alter);
--         permissions, role_permissions (insert rows)

ALTER TABLE stock_ledger
  MODIFY movement_type ENUM('RECEIPT','ISSUE','ADJUST_IN','ADJUST_OUT','SALE','SALE_RETURN') NOT NULL,
  MODIFY source_type   ENUM('PURCHASE_RECEIPT','ADJUSTMENT','PHARMACY_SALE') NOT NULL;

CREATE TABLE pharmacy_sales (
  id                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id             BIGINT UNSIGNED NOT NULL,
  sale_no               VARCHAR(20)  NOT NULL,
  sale_type             ENUM('PRESCRIPTION','COUNTER') NOT NULL,
  patient_id            BIGINT UNSIGNED NULL,
  consultation_id       BIGINT UNSIGNED NULL,           -- set for a prescription sale
  customer_name         VARCHAR(120) NULL,              -- a counter customer who is not a registered patient (optional)
  customer_mobile       VARCHAR(15)  NULL,
  sale_date             DATE         NOT NULL,
  gross_amount          DECIMAL(10,2) NOT NULL,
  line_discount_total   DECIMAL(10,2) NOT NULL DEFAULT 0,
  bill_discount_amount  DECIMAL(10,2) NOT NULL DEFAULT 0,
  bill_discount_reason  VARCHAR(150) NULL,
  total_amount          DECIMAL(10,2) NOT NULL,
  status                ENUM('ACTIVE','CANCELLED') NOT NULL DEFAULT 'ACTIVE',
  cancelled_at          DATETIME(3)  NULL,
  cancelled_by          BIGINT UNSIGNED NULL,
  cancel_reason         VARCHAR(250) NULL,
  credit_note_no        VARCHAR(20)  NULL,
  created_at            DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by            BIGINT UNSIGNED NOT NULL,
  CONSTRAINT uk_pharmacy_sales_no UNIQUE (campus_id, sale_no),
  CONSTRAINT uk_pharmacy_sales_credit_note UNIQUE (campus_id, credit_note_no),
  CONSTRAINT fk_pharmacy_sales_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_pharmacy_sales_patients FOREIGN KEY (patient_id) REFERENCES patients (id),
  CONSTRAINT fk_pharmacy_sales_consultations FOREIGN KEY (consultation_id) REFERENCES consultations (id),
  CONSTRAINT fk_pharmacy_sales_created_by FOREIGN KEY (created_by) REFERENCES users (id),
  CONSTRAINT fk_pharmacy_sales_cancelled_by FOREIGN KEY (cancelled_by) REFERENCES users (id),
  CONSTRAINT chk_pharmacy_sales_type CHECK (sale_type = 'COUNTER' OR (patient_id IS NOT NULL AND consultation_id IS NOT NULL)),
  CONSTRAINT chk_pharmacy_sales_amounts CHECK (
    line_discount_total >= 0 AND bill_discount_amount >= 0
    AND total_amount = gross_amount - line_discount_total - bill_discount_amount),
  CONSTRAINT chk_pharmacy_sales_cancel CHECK (
    (status = 'ACTIVE' AND cancelled_at IS NULL AND credit_note_no IS NULL)
    OR (status = 'CANCELLED' AND cancelled_at IS NOT NULL AND cancelled_by IS NOT NULL AND cancel_reason IS NOT NULL AND credit_note_no IS NOT NULL)),
  INDEX idx_pharmacy_sales_date (campus_id, sale_date),
  INDEX idx_pharmacy_sales_patient (patient_id, sale_date),
  INDEX idx_pharmacy_sales_consultation (consultation_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE pharmacy_sale_lines (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  sale_id          BIGINT UNSIGNED NOT NULL,
  line_no          SMALLINT UNSIGNED NOT NULL,
  item_id          BIGINT UNSIGNED NOT NULL,
  batch_id         BIGINT UNSIGNED NOT NULL,
  prescription_id  BIGINT UNSIGNED NULL,               -- the consultation_prescriptions row this line dispenses
  item_code        VARCHAR(15)  NOT NULL,
  item_name        VARCHAR(150) NOT NULL,
  batch_no         VARCHAR(40)  NOT NULL,
  expiry_date      DATE         NULL,
  quantity         INT UNSIGNED NOT NULL,
  rate             DECIMAL(10,2) NOT NULL,             -- the batch's MRP on the day, taken on the server
  amount           DECIMAL(10,2) NOT NULL,             -- quantity x rate
  discount_amount  DECIMAL(10,2) NOT NULL DEFAULT 0,
  discount_reason  VARCHAR(150) NULL,
  net_amount       DECIMAL(10,2) NOT NULL,
  CONSTRAINT uk_pharmacy_sale_lines_no UNIQUE (sale_id, line_no),
  CONSTRAINT uk_pharmacy_sale_lines_batch UNIQUE (sale_id, batch_id),
  CONSTRAINT fk_pharmacy_sale_lines_sales FOREIGN KEY (sale_id) REFERENCES pharmacy_sales (id),
  CONSTRAINT fk_pharmacy_sale_lines_items FOREIGN KEY (item_id) REFERENCES items (id),
  CONSTRAINT fk_pharmacy_sale_lines_batches FOREIGN KEY (batch_id) REFERENCES stock_batches (id),
  CONSTRAINT fk_pharmacy_sale_lines_prescriptions FOREIGN KEY (prescription_id) REFERENCES consultation_prescriptions (id),
  CONSTRAINT chk_pharmacy_sale_lines_quantity CHECK (quantity > 0),
  CONSTRAINT chk_pharmacy_sale_lines_discount CHECK (discount_amount >= 0 AND discount_amount <= amount AND net_amount = amount - discount_amount),
  INDEX idx_pharmacy_sale_lines_batch (batch_id),
  INDEX idx_pharmacy_sale_lines_prescription (prescription_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE pharmacy_payments (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id   BIGINT UNSIGNED NOT NULL,
  sale_id     BIGINT UNSIGNED NOT NULL,
  receipt_no  VARCHAR(20)  NOT NULL,
  amount      DECIMAL(10,2) NOT NULL,
  mode        ENUM('CASH','UPI','CARD') NOT NULL,
  reference   VARCHAR(40)  NULL,
  received_at DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  received_by BIGINT UNSIGNED NOT NULL,
  CONSTRAINT uk_pharmacy_payments_receipt UNIQUE (campus_id, receipt_no),
  CONSTRAINT fk_pharmacy_payments_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_pharmacy_payments_sales FOREIGN KEY (sale_id) REFERENCES pharmacy_sales (id),
  CONSTRAINT fk_pharmacy_payments_users FOREIGN KEY (received_by) REFERENCES users (id),
  CONSTRAINT chk_pharmacy_payments_amount CHECK (amount > 0),
  INDEX idx_pharmacy_payments_sale (sale_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE pharmacy_refunds (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id    BIGINT UNSIGNED NOT NULL,
  sale_id      BIGINT UNSIGNED NOT NULL,
  amount       DECIMAL(10,2) NOT NULL,
  mode         ENUM('CASH','UPI','CARD') NOT NULL,
  reference    VARCHAR(40)  NULL,
  refunded_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  refunded_by  BIGINT UNSIGNED NOT NULL,
  CONSTRAINT fk_pharmacy_refunds_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_pharmacy_refunds_sales FOREIGN KEY (sale_id) REFERENCES pharmacy_sales (id),
  CONSTRAINT fk_pharmacy_refunds_users FOREIGN KEY (refunded_by) REFERENCES users (id),
  CONSTRAINT chk_pharmacy_refunds_amount CHECK (amount > 0),
  INDEX idx_pharmacy_refunds_sale (sale_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('PHARM.ACCESS',       'PHARM', 'Open the Pharmacy sales page'),
  ('PHARM.VIEW',         'PHARM', 'View pharmacy sales'),
  ('PHARM.ADD',          'PHARM', 'Make a pharmacy sale (prescription or counter) and read the prescriptions to dispense'),
  ('PHARM.DISCOUNT.ADD', 'PHARM', 'Give a discount on a pharmacy sale line or on the whole sale'),
  ('PHARM.PAYMENT.ADD',  'PHARM', 'Take a payment for a pharmacy sale (cash / UPI / card)'),
  ('PHARM.CANCEL.ADD',   'PHARM', 'Cancel a pharmacy sale (the stock goes back)'),
  ('PHARM.REFUND.ADD',   'PHARM', 'Give money back for a cancelled pharmacy sale');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.module = 'PHARM'
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
