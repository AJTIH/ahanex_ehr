-- IP module, part bill: the rights of the Part bill screen. The part bill is worked out on demand from the charges and the ledger that already exist (it has
-- no number and no saved record), so this migration changes no table: it only inserts the rights.
-- Rights (module IP): IP.PARTBILL.ACCESS / VIEW (see the charges of an admitted patient up to a date; every read is audited) / PRINT. Super admin and Admin get all.
-- Tables: permissions, role_permissions (insert rows)

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('IP.PARTBILL.ACCESS', 'IP', 'Open the Part bill page'),
  ('IP.PARTBILL.VIEW',   'IP', 'See the charges of an admitted patient up to a date by category, with the advance paid and the amount payable (every read is audited)'),
  ('IP.PARTBILL.PRINT',  'IP', 'Print a part bill');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('IP.PARTBILL.ACCESS', 'IP.PARTBILL.VIEW', 'IP.PARTBILL.PRINT')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
