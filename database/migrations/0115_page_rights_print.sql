-- Page-wise rights for the clinical pages: Print as a new action, the rights of the prescription and procedure-request sections of the consultation,
-- and the pending-request lists of procedure billing and the pharmacy. Printing a visit slip, bill, pharmacy sale or prescription now needs its
-- own Print right; the pending lists need their own View right.
--   Super admin and Admin get all of them; the Doctor role gets the consultation ones (prescription, procedure requests);
--   the Receptionist gets VISIT.PRINT (the front desk already prints the visit slip and receipt). Billing and pharmacy roles get nothing new:
--   give BILL.PRINT / BILL.PENDING.VIEW / PHARM.PRINT / PHARM.PENDING.VIEW in the role editor.
-- Tables: permissions, role_permissions (insert rows)

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('VISIT.PRINT', 'VISIT', 'Print the visit slip and the receipt of a visit (receipt PDF)'),
  ('BILL.PRINT', 'BILL', 'Print a procedure bill, its receipts and credit note'),
  ('BILL.PENDING.VIEW', 'BILL', 'See the procedure requests of the doctors waiting to be billed, and print their prescription'),
  ('PHARM.PRINT', 'PHARM', 'Print a pharmacy sale, its receipts and credit note'),
  ('PHARM.PENDING.VIEW', 'PHARM', 'See the medicines prescribed by the doctors waiting to be dispensed, and print their prescription'),
  ('OPD.PRESCRIPTION.VIEW', 'OPD', 'See the prescription of a consultation (medicines)'),
  ('OPD.PRESCRIPTION.ADD', 'OPD', 'Add medicines to the prescription of one''s own consultation'),
  ('OPD.PRESCRIPTION.EDIT', 'OPD', 'Change or remove medicines already saved on the prescription (while the consultation is open)'),
  ('OPD.PRESCRIPTION.PRINT', 'OPD', 'Print the prescription of a completed consultation'),
  ('OPD.PROCEDURE.VIEW', 'OPD', 'See the procedure requests of a consultation'),
  ('OPD.PROCEDURE.ADD', 'OPD', 'Request procedures in one''s own consultation and mark favourite procedures'),
  ('OPD.PROCEDURE.EDIT', 'OPD', 'Change or remove procedure requests already saved (while the consultation is open)');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('VISIT.PRINT', 'BILL.PRINT', 'BILL.PENDING.VIEW', 'PHARM.PRINT', 'PHARM.PENDING.VIEW', 'OPD.PRESCRIPTION.VIEW', 'OPD.PRESCRIPTION.ADD', 'OPD.PRESCRIPTION.EDIT', 'OPD.PRESCRIPTION.PRINT', 'OPD.PROCEDURE.VIEW', 'OPD.PROCEDURE.ADD', 'OPD.PROCEDURE.EDIT')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('OPD.PRESCRIPTION.VIEW', 'OPD.PRESCRIPTION.ADD', 'OPD.PRESCRIPTION.EDIT', 'OPD.PRESCRIPTION.PRINT', 'OPD.PROCEDURE.VIEW', 'OPD.PROCEDURE.ADD', 'OPD.PROCEDURE.EDIT')
WHERE r.code = 'DOCTOR';

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code = 'VISIT.PRINT'
WHERE r.code = 'RECEPTIONIST';
