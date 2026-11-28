-- 0028_doc_module_access_permission.sql
-- What/why: the new Doc module (placeholder landing page at /doc, built on the shared document engine in M5). Adds its
--           module-access right DOC.ACCESS. Super Administrator and Administrator get it; every other role (including
--           the Viewer) gets nothing until an administrator grants it in the role editor.
--           Requested by the product owner on 2026-11-18.
-- Tables: permissions (insert row), role_permissions (insert rows)

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('DOC.ACCESS', 'MODULE', 'Open the Doc module');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code = 'DOC.ACCESS'
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
