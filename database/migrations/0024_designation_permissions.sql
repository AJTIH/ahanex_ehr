-- 0024_designation_permissions.sql
-- What/why: M2 slice 2 - the Designations master (Settings & Master -> Organisation). The designations table already
--           exists (migration 0001, is_active from 0006/0007), so this only adds the rights: Access = open the menu, View,
--           Add, Edit (designations are deactivated, never deleted, so no Delete right). Given to the Super Administrator
--           and Administrator for the whole campus; the Viewer gets Access + View only. Custom roles get nothing until an
--           administrator grants it. Codes are issued by the server (DSG0001 ...) from document_sequences.
-- Tables: permissions (insert rows), role_permissions (insert rows)

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('DESIGNATION.ACCESS', 'ORG', 'Open the Designations menu'),
  ('DESIGNATION.VIEW',   'ORG', 'View designations'),
  ('DESIGNATION.ADD',    'ORG', 'Create designations'),
  ('DESIGNATION.EDIT',   'ORG', 'Edit and deactivate designations');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('DESIGNATION.ACCESS', 'DESIGNATION.VIEW', 'DESIGNATION.ADD', 'DESIGNATION.EDIT')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('DESIGNATION.ACCESS', 'DESIGNATION.VIEW')
WHERE r.code = 'VIEWER';
