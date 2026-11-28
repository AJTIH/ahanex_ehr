-- 0025_campus_organization_permissions.sql
-- What/why: M2 slice 3 - view/edit the one campus and its eight organizations (Settings & Master -> Organisation).
--           The tables already exist (0001, 0006/0007, 0016), so this only adds rights. There is no Add and no Delete:
--           the campus and its organizations are fixed by the business (Q1) and are deactivated, never deleted.
--           ORGANIZATION.*  Access / View / Edit   (scoped by organization)
--           CAMPUS_PROFILE.* Access / View / Edit  (campus-wide only). Not "CAMPUS.*": that prefix opens the Campus Management module.
--           Super Administrator and Administrator get all; the Viewer gets Access + View. Custom roles get nothing until granted.
-- Tables: permissions (insert rows), role_permissions (insert rows)

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('ORGANIZATION.ACCESS',   'ORG', 'Open the Organizations menu'),
  ('ORGANIZATION.VIEW',     'ORG', 'View organizations'),
  ('ORGANIZATION.EDIT',     'ORG', 'Edit and deactivate organizations'),
  ('CAMPUS_PROFILE.ACCESS', 'ORG', 'Open the Campus menu'),
  ('CAMPUS_PROFILE.VIEW',   'ORG', 'View the campus details'),
  ('CAMPUS_PROFILE.EDIT',   'ORG', 'Edit the campus name and time zone');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('ORGANIZATION.ACCESS', 'ORGANIZATION.VIEW', 'ORGANIZATION.EDIT',
                                 'CAMPUS_PROFILE.ACCESS', 'CAMPUS_PROFILE.VIEW', 'CAMPUS_PROFILE.EDIT')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('ORGANIZATION.ACCESS', 'ORGANIZATION.VIEW', 'CAMPUS_PROFILE.ACCESS', 'CAMPUS_PROFILE.VIEW')
WHERE r.code = 'VIEWER';
