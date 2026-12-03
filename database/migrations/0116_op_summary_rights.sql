-- The OP treatment summary of a visit (one A4 page: complaint, findings, diagnosis, medicines with what was dispensed, procedures with what was
-- billed, advice, follow-up and the visit charges). Its own rights: OPD.SUMMARY.VIEW (open it) and OPD.SUMMARY.PRINT (print it).
-- Super admin and Admin get both; the Doctor role gets both. Any other role is given them in the role editor.
-- Tables: permissions, role_permissions (insert rows)

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('OPD.SUMMARY.VIEW',  'OPD', 'Open the OP treatment summary of a completed visit (every read is audited)'),
  ('OPD.SUMMARY.PRINT', 'OPD', 'Print the OP treatment summary of a visit');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('OPD.SUMMARY.VIEW', 'OPD.SUMMARY.PRINT')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN', 'DOCTOR');
