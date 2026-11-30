-- 0093_billing_discounts_payments_cancellation.sql
-- Clinic, procedure billing part 2 (approved 2026-11-29: line and bill discounts with a reason, payments at save and later, cancellation
-- with a credit note and a refund). No GST (decided: not yet).
-- What/why: bill_lines   + discount_amount, discount_reason, net_amount   (amount stays quantity x rate; net = amount - discount)
--           bills        + gross_amount, line_discount_total, bill_discount_amount, bill_discount_reason, status, cancel fields,
--                          credit_note_no (from the REFUND series). total_amount stays the amount payable:
--                          total_amount = gross_amount - line_discount_total - bill_discount_amount
--           bill_payments  money received for a bill (cash / UPI / card), receipt number from the PAYMENT series. Append-only.
--           bill_refunds   money given back for a cancelled bill. Append-only. A cancelled bill keeps its payments; what is still to be
--                          returned is (paid - refunded), so a refund can be given at once or later.
--           A bill is never deleted. Cancelling sets status CANCELLED with who, when, why and the credit note number.
--           Rights: BILL.DISCOUNT.ADD (give a discount), BILL.PAYMENT.ADD (take a payment), BILL.CANCEL.ADD (cancel a bill),
--           BILL.REFUND.ADD (give money back). Administrators get all four; other roles are given them in the role editor.
-- Tables: bill_lines, bills (alter); bill_payments, bill_refunds (create); permissions, role_permissions (insert rows)

ALTER TABLE bill_lines
  ADD COLUMN discount_amount DECIMAL(10,2) NOT NULL DEFAULT 0 AFTER amount,
  ADD COLUMN discount_reason VARCHAR(150) NULL AFTER discount_amount,
  ADD COLUMN net_amount      DECIMAL(10,2) NOT NULL DEFAULT 0 AFTER discount_reason;

UPDATE bill_lines SET net_amount = amount;

ALTER TABLE bill_lines
  ADD CONSTRAINT chk_bill_lines_discount CHECK (discount_amount >= 0 AND discount_amount <= amount AND net_amount = amount - discount_amount);

ALTER TABLE bills
  ADD COLUMN gross_amount         DECIMAL(10,2) NOT NULL DEFAULT 0 AFTER bill_date,
  ADD COLUMN line_discount_total  DECIMAL(10,2) NOT NULL DEFAULT 0 AFTER gross_amount,
  ADD COLUMN bill_discount_amount DECIMAL(10,2) NOT NULL DEFAULT 0 AFTER line_discount_total,
  ADD COLUMN bill_discount_reason VARCHAR(150) NULL AFTER bill_discount_amount,
  ADD COLUMN status               ENUM('ACTIVE','CANCELLED') NOT NULL DEFAULT 'ACTIVE' AFTER total_amount,
  ADD COLUMN cancelled_at         DATETIME(3) NULL AFTER status,
  ADD COLUMN cancelled_by         BIGINT UNSIGNED NULL AFTER cancelled_at,
  ADD COLUMN cancel_reason        VARCHAR(250) NULL AFTER cancelled_by,
  ADD COLUMN credit_note_no       VARCHAR(20) NULL AFTER cancel_reason;

UPDATE bills SET gross_amount = total_amount;

ALTER TABLE bills
  ADD CONSTRAINT fk_bills_cancelled_by FOREIGN KEY (cancelled_by) REFERENCES users (id),
  ADD CONSTRAINT uk_bills_credit_note UNIQUE (campus_id, credit_note_no),
  ADD CONSTRAINT chk_bills_amounts CHECK (
    line_discount_total >= 0 AND bill_discount_amount >= 0
    AND total_amount = gross_amount - line_discount_total - bill_discount_amount),
  ADD CONSTRAINT chk_bills_cancel CHECK (
    (status = 'ACTIVE' AND cancelled_at IS NULL AND credit_note_no IS NULL)
    OR (status = 'CANCELLED' AND cancelled_at IS NOT NULL AND cancelled_by IS NOT NULL AND cancel_reason IS NOT NULL AND credit_note_no IS NOT NULL));

CREATE TABLE bill_payments (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id   BIGINT UNSIGNED NOT NULL,
  bill_id     BIGINT UNSIGNED NOT NULL,
  receipt_no  VARCHAR(20)  NOT NULL,
  amount      DECIMAL(10,2) NOT NULL,
  mode        ENUM('CASH','UPI','CARD') NOT NULL,
  reference   VARCHAR(40)  NULL,                    -- UPI transaction id / card approval code, never a card number
  received_at DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  received_by BIGINT UNSIGNED NOT NULL,
  CONSTRAINT uk_bill_payments_receipt UNIQUE (campus_id, receipt_no),
  CONSTRAINT fk_bill_payments_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_bill_payments_bills FOREIGN KEY (bill_id) REFERENCES bills (id),
  CONSTRAINT fk_bill_payments_users FOREIGN KEY (received_by) REFERENCES users (id),
  CONSTRAINT chk_bill_payments_amount CHECK (amount > 0),
  INDEX idx_bill_payments_bill (bill_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE bill_refunds (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id    BIGINT UNSIGNED NOT NULL,
  bill_id      BIGINT UNSIGNED NOT NULL,
  amount       DECIMAL(10,2) NOT NULL,
  mode         ENUM('CASH','UPI','CARD') NOT NULL,
  reference    VARCHAR(40)  NULL,
  refunded_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  refunded_by  BIGINT UNSIGNED NOT NULL,
  CONSTRAINT fk_bill_refunds_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_bill_refunds_bills FOREIGN KEY (bill_id) REFERENCES bills (id),
  CONSTRAINT fk_bill_refunds_users FOREIGN KEY (refunded_by) REFERENCES users (id),
  CONSTRAINT chk_bill_refunds_amount CHECK (amount > 0),
  INDEX idx_bill_refunds_bill (bill_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('BILL.DISCOUNT.ADD', 'BILL', 'Give a discount on a line or on the whole bill'),
  ('BILL.PAYMENT.ADD',  'BILL', 'Take a payment for a bill (cash / UPI / card)'),
  ('BILL.CANCEL.ADD',   'BILL', 'Cancel a bill'),
  ('BILL.REFUND.ADD',   'BILL', 'Give money back for a cancelled bill');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('BILL.DISCOUNT.ADD', 'BILL.PAYMENT.ADD', 'BILL.CANCEL.ADD', 'BILL.REFUND.ADD')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
