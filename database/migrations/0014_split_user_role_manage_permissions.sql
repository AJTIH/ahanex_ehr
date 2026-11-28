-- 0014_split_user_role_manage_permissions.sql
-- What/why: the single USER.MANAGE and ROLE.MANAGE rights are split into Add and Edit so the role editor can
--           show Access / View / Add / Edit / Run per menu. USER.ADD creates users; USER.EDIT covers everything
--           else USER.MANAGE did (edit, lock/disable, password link, two-factor reset). ROLE.ADD creates roles;
--           ROLE.EDIT edits roles, their permissions and user-role assignments. Every role that held MANAGE is
--           given both new rights, so nobody gains or loses access; the MANAGE rows are then removed.
--           Approved by the product owner on 2026-10-27.
-- Tables: permissions (insert/delete rows), role_permissions (copy/delete rows)

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('USER.ADD',  'USER', 'Create users'),
  ('USER.EDIT', 'USER', 'Edit, lock, disable and reset users'),
  ('ROLE.ADD',  'ROLE', 'Create roles'),
  ('ROLE.EDIT', 'ROLE', 'Edit roles, their permissions and user assignments');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT rp.role_id, n.id
FROM role_permissions rp
JOIN permissions o ON o.id = rp.permission_id AND o.code = 'USER.MANAGE'
JOIN permissions n ON n.code IN ('USER.ADD', 'USER.EDIT');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT rp.role_id, n.id
FROM role_permissions rp
JOIN permissions o ON o.id = rp.permission_id AND o.code = 'ROLE.MANAGE'
JOIN permissions n ON n.code IN ('ROLE.ADD', 'ROLE.EDIT');

DELETE rp FROM role_permissions rp
JOIN permissions p ON p.id = rp.permission_id
WHERE p.code IN ('USER.MANAGE', 'ROLE.MANAGE');

DELETE FROM permissions WHERE code IN ('USER.MANAGE', 'ROLE.MANAGE');
