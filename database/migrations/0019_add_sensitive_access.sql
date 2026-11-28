-- 0019_add_sensitive_access.sql
-- What/why: sensitive employee data (bank details, government IDs, medical and disciplinary records, salary) needs TWO
--           keys: a role that holds the sensitive permission (HR.SENSITIVE.VIEW, PAYROLL.VIEW) AND the per-user switch
--           "Allow sensitive-data access", which only a Super Administrator or Administrator can turn on. A role alone
--           never opens it; the switch alone opens nothing. users.sensitive_access is that switch (off for everyone
--           today). The two permissions are added here and given to the Super Administrator and Administrator roles;
--           the Viewer and any custom role do not get them. Every read of a sensitive field is audited by the service.
--           Approved by the product owner on 2026-10-27 (open question Q6).
-- Tables: users (ADD sensitive_access), permissions (insert rows), role_permissions (insert rows)

ALTER TABLE users
  ADD COLUMN sensitive_access TINYINT(1) NOT NULL DEFAULT 0 AFTER otp_enabled;

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('HR.SENSITIVE.VIEW', 'HR',      'View sensitive employee data: bank details, government IDs, medical and disciplinary records'),
  ('PAYROLL.VIEW',      'PAYROLL', 'View salary and payroll amounts');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('HR.SENSITIVE.VIEW', 'PAYROLL.VIEW')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
