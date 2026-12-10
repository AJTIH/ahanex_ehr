-- IP module, IP advance: a dedicated advance desk. One advance is a numbered header; each payment mode it was paid in (cash, cheque / DD / bank transfer, card)
-- is one ADVANCE entry of the existing IP ledger (ip_account_entries), linked to the header, so the account, refunds, final bill and reports are unchanged.
--   ip_advances          the header: advance number (series IP_ADVANCE), date, description, total, who took it, and when cancelled the who, when and why.
--                        request_id is a one-time id the form makes when it opens: a second save with the same id is refused, so a double click takes one advance.
--   ip_account_entries   gains advance_id (the header) and the details of how it was paid: instrument_type (CHEQUE, DD, TRANSFER), bank, instrument_date,
--                        card_last4 and machine. Only the LAST 4 DIGITS of a card are kept: never the card number, expiry or name on card.
--                        The mode column (VARCHAR(4)) now also holds CHQ, DD and TRF. Existing rows are untouched (the new columns are NULL).
-- Rights (module IP): IP.ADVANCE.ACCESS / VIEW / ADD (take an advance) / PRINT / CANCEL.ADD (cancel an advance, with a reason). Super admin and Admin get all.
-- Tables: ip_advances (create); ip_account_entries (alter); permissions, role_permissions (insert rows)

CREATE TABLE ip_advances (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id      BIGINT UNSIGNED NOT NULL,
  admission_id   BIGINT UNSIGNED NOT NULL,
  advance_no     VARCHAR(20)  NOT NULL,
  advance_date   DATE         NOT NULL,
  description    VARCHAR(150) NOT NULL,
  total          DECIMAL(12,2) NOT NULL,                 -- the sum of its entries, worked out on the server
  request_id     CHAR(36)     NULL,                      -- the one-time id of the form that took it (double-submit guard)
  status         VARCHAR(10)  NOT NULL DEFAULT 'ACTIVE', -- ACTIVE, CANCELLED
  cancelled_at   DATETIME(3)  NULL,
  cancelled_by   BIGINT UNSIGNED NULL,
  cancel_reason  VARCHAR(250) NULL,
  created_at     DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by     BIGINT UNSIGNED NOT NULL,
  CONSTRAINT uk_ip_advances_no UNIQUE (campus_id, advance_no),
  CONSTRAINT uk_ip_advances_request UNIQUE (campus_id, request_id),
  CONSTRAINT fk_ip_advances_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_ip_advances_admissions FOREIGN KEY (admission_id) REFERENCES ip_admissions (id),
  CONSTRAINT fk_ip_advances_created_by FOREIGN KEY (created_by) REFERENCES users (id),
  CONSTRAINT fk_ip_advances_cancelled_by FOREIGN KEY (cancelled_by) REFERENCES users (id),
  CONSTRAINT chk_ip_advances_total CHECK (total > 0),
  INDEX idx_ip_advances_admission (admission_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

ALTER TABLE ip_account_entries
  ADD COLUMN advance_id       BIGINT UNSIGNED NULL AFTER admission_id,
  ADD COLUMN instrument_type  VARCHAR(8)  NULL AFTER reference,  -- CHEQUE, DD, TRANSFER
  ADD COLUMN bank             VARCHAR(80) NULL AFTER instrument_type,
  ADD COLUMN instrument_date  DATE        NULL AFTER bank,
  ADD COLUMN card_last4       CHAR(4)     NULL AFTER instrument_date,
  ADD COLUMN machine          VARCHAR(40) NULL AFTER card_last4,
  ADD CONSTRAINT fk_ip_account_entries_advances FOREIGN KEY (advance_id) REFERENCES ip_advances (id),
  ADD INDEX idx_ip_account_entries_advance (advance_id);

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('IP.ADVANCE.ACCESS',     'IP', 'Open the IP advance page'),
  ('IP.ADVANCE.VIEW',       'IP', 'Find an admitted patient and see the advances taken on the admission'),
  ('IP.ADVANCE.ADD',        'IP', 'Take an advance (cash, cheque / DD / bank transfer, card) on an admission'),
  ('IP.ADVANCE.PRINT',      'IP', 'Print an advance receipt'),
  ('IP.ADVANCE.CANCEL.ADD', 'IP', 'Cancel an advance (with a reason) while none of its money was refunded or adjusted');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('IP.ADVANCE.ACCESS', 'IP.ADVANCE.VIEW', 'IP.ADVANCE.ADD', 'IP.ADVANCE.PRINT', 'IP.ADVANCE.CANCEL.ADD')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
