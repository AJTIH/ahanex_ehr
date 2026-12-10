-- IP discharge billing (doc/plan/design-ip-discharge-billing.md). The final bill shows the stay by procedure category and is settled in one save.
--   ip_interim_bill_lines  gross_amount and discount_amount of the line (NULL on interim bills and on bills made before this); category widened to the
--                          length of a procedure category name.
--   ip_interim_bills       request_id: one save of the Discharge billing screen makes one bill (double click / resend). NULL for every other bill.
-- Rights (module IP): IP.DISCHARGEBILL.ACCESS / VIEW. Saving uses the existing discharge billing and IP billing rights. Super admin and Admin get them.
-- Tables: ip_interim_bill_lines, ip_interim_bills (alter); permissions, role_permissions (insert rows)

ALTER TABLE ip_interim_bill_lines
  MODIFY COLUMN category VARCHAR(150) NOT NULL,
  ADD COLUMN gross_amount    DECIMAL(12,2) NULL AFTER description,
  ADD COLUMN discount_amount DECIMAL(12,2) NULL AFTER gross_amount;

ALTER TABLE ip_interim_bills
  ADD COLUMN request_id CHAR(36) NULL AFTER bill_type,
  ADD CONSTRAINT uk_ip_interim_bills_request UNIQUE (campus_id, request_id);

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('IP.DISCHARGEBILL.ACCESS', 'IP', 'Open the Discharge billing page'),
  ('IP.DISCHARGEBILL.VIEW',   'IP', 'See the discharge bill of a patient');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('IP.DISCHARGEBILL.ACCESS', 'IP.DISCHARGEBILL.VIEW')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
