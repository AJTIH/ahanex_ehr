-- IP module, part 7: IP billing. One running account per admission. The charges come from their own parts and are only READ here (every charge has its
-- source: a room rent line, a service line, a medicine issue); what IP billing owns is the money side and the statements:
--   ip_account_entries    the patient's ledger: ADVANCE (counts against the bill), DEPOSIT (a refundable security deposit, held apart), PAYMENT (against the
--                         outstanding), DEPOSIT_ADJUST (a deposit moved into the bill), REFUND_ADVANCE and REFUND_DEPOSIT (money given back), DISCOUNT (a
--                         discount on the whole account, with its reason). Receipts and refunds take numbers from the PAYMENT and REFUND series. Never edited
--                         or deleted: a cancellation is status CANCELLED with who, when and why.
--   ip_interim_bills      a statement of the account at a moment (number from the IP_BILL series): the totals, with ip_interim_bill_lines the charges by
--                         category as they were. Generating one changes nothing in the account.
--   ip_insurance_auths    the insurance / corporate / government authorizations of the admission: insurer, policy, authorization number, approved amount and
--                         the status of the approval or claim (PENDING, APPROVED, PARTIAL, REJECTED, SETTLED).
-- The outstanding is (charges - discounts) - (advances + payments + deposits adjusted - advances refunded); a negative outstanding is a credit that can be
-- refunded. The deposit held is deposits - deposits refunded - deposits adjusted. The final bill comes with discharge.
-- Rights (module IP): IP.BILL.ACCESS / VIEW / ADD (take money, generate an interim bill, record authorizations) / PRINT, IP.BILL.DISCOUNT.ADD,
-- IP.BILL.REFUND.ADD, IP.BILL.CANCEL.ADD. Super admin and Admin get all of them.
-- Tables: ip_account_entries, ip_interim_bills, ip_interim_bill_lines, ip_insurance_auths (create); permissions, role_permissions (insert rows)

CREATE TABLE ip_account_entries (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id      BIGINT UNSIGNED NOT NULL,
  admission_id   BIGINT UNSIGNED NOT NULL,
  entry_type     VARCHAR(16)  NOT NULL,                  -- ADVANCE, DEPOSIT, PAYMENT, DEPOSIT_ADJUST, REFUND_ADVANCE, REFUND_DEPOSIT, DISCOUNT
  amount         DECIMAL(10,2) NOT NULL,
  mode           VARCHAR(4)   NULL,                      -- CASH, UPI, CARD (money in or out); NULL for an adjustment or a discount
  reference      VARCHAR(40)  NULL,                      -- the transaction or approval number of UPI / card
  document_no    VARCHAR(20)  NULL,                      -- the receipt number (money in) or the refund number (money out)
  reason         VARCHAR(250) NULL,                      -- why: a refund, a discount, an adjustment
  status         VARCHAR(10)  NOT NULL DEFAULT 'ACTIVE',
  cancelled_at   DATETIME(3)  NULL,
  cancelled_by   BIGINT UNSIGNED NULL,
  cancel_reason  VARCHAR(250) NULL,
  created_at     DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by     BIGINT UNSIGNED NOT NULL,
  CONSTRAINT fk_ip_account_entries_admissions FOREIGN KEY (admission_id) REFERENCES ip_admissions (id),
  CONSTRAINT fk_ip_account_entries_users FOREIGN KEY (created_by) REFERENCES users (id),
  CONSTRAINT chk_ip_account_entries_amount CHECK (amount > 0),
  INDEX idx_ip_account_entries_admission (admission_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE ip_interim_bills (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id         BIGINT UNSIGNED NOT NULL,
  admission_id      BIGINT UNSIGNED NOT NULL,
  bill_no           VARCHAR(20)  NOT NULL,
  gross_amount      DECIMAL(12,2) NOT NULL,
  line_discount     DECIMAL(12,2) NOT NULL,
  account_discount  DECIMAL(12,2) NOT NULL,
  net_payable       DECIMAL(12,2) NOT NULL,
  received          DECIMAL(12,2) NOT NULL,
  deposit_held      DECIMAL(12,2) NOT NULL,
  balance           DECIMAL(12,2) NOT NULL,              -- the outstanding when the statement was made; negative = a credit with the patient
  generated_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  generated_by      BIGINT UNSIGNED NOT NULL,
  CONSTRAINT uk_ip_interim_bills_no UNIQUE (campus_id, bill_no),
  CONSTRAINT fk_ip_interim_bills_admissions FOREIGN KEY (admission_id) REFERENCES ip_admissions (id),
  CONSTRAINT fk_ip_interim_bills_users FOREIGN KEY (generated_by) REFERENCES users (id),
  INDEX idx_ip_interim_bills_admission (admission_id, generated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE ip_interim_bill_lines (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  bill_id     BIGINT UNSIGNED NOT NULL,
  line_no     SMALLINT UNSIGNED NOT NULL,
  category    VARCHAR(40)  NOT NULL,                     -- Room rent, Pharmacy, or the service group
  description VARCHAR(150) NOT NULL,
  amount      DECIMAL(12,2) NOT NULL,                    -- the net charge of the category on that day
  CONSTRAINT uk_ip_interim_bill_lines UNIQUE (bill_id, line_no),
  CONSTRAINT fk_ip_interim_bill_lines_bills FOREIGN KEY (bill_id) REFERENCES ip_interim_bills (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE ip_insurance_auths (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id        BIGINT UNSIGNED NOT NULL,
  admission_id     BIGINT UNSIGNED NOT NULL,
  insurer          VARCHAR(120) NOT NULL,
  policy_no        VARCHAR(40)  NOT NULL,
  auth_no          VARCHAR(40)  NULL,
  approved_amount  DECIMAL(12,2) NULL,
  status           VARCHAR(10)  NOT NULL DEFAULT 'PENDING',   -- PENDING, APPROVED, PARTIAL, REJECTED, SETTLED
  remarks          VARCHAR(250) NULL,
  created_at       DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by       BIGINT UNSIGNED NOT NULL,
  updated_at       DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  updated_by       BIGINT UNSIGNED NULL,
  CONSTRAINT fk_ip_insurance_auths_admissions FOREIGN KEY (admission_id) REFERENCES ip_admissions (id),
  CONSTRAINT fk_ip_insurance_auths_users FOREIGN KEY (created_by) REFERENCES users (id),
  INDEX idx_ip_insurance_auths_admission (admission_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('IP.BILL.ACCESS',        'IP', 'Open the IP billing pages'),
  ('IP.BILL.VIEW',          'IP', 'See the running account, the ledger and the statements of admissions (every read is audited)'),
  ('IP.BILL.ADD',           'IP', 'Take an advance, a deposit or a payment, adjust a deposit, make an interim bill and record insurance authorizations'),
  ('IP.BILL.PRINT',         'IP', 'Print an interim bill statement and a receipt'),
  ('IP.BILL.DISCOUNT.ADD',  'IP', 'Give a discount on the whole account (with a reason)'),
  ('IP.BILL.REFUND.ADD',    'IP', 'Give money back: an excess advance or a deposit'),
  ('IP.BILL.CANCEL.ADD',    'IP', 'Cancel a receipt, a refund or a discount of the account (with a reason)');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('IP.BILL.ACCESS', 'IP.BILL.VIEW', 'IP.BILL.ADD', 'IP.BILL.PRINT', 'IP.BILL.DISCOUNT.ADD', 'IP.BILL.REFUND.ADD', 'IP.BILL.CANCEL.ADD')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
