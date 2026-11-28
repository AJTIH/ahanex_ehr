-- 0017_add_menu_access_permissions.sql
-- What/why: the role editor's "Access" column - the right to open a menu (its sidebar link, its Settings tile, the menu
--           search result and its page), separate from View / Add / Edit / Run which still guard every operation on the
--           server. Adds USER.ACCESS, ROLE.ACCESS, FILE.ACCESS and BIS.FETCH.ACCESS and gives each to every role that
--           already holds any other right in that menu, so nobody loses a menu they can use today.
--           Requested by the product owner on 2026-10-27 (role redesign).
-- Tables: permissions (insert rows), role_permissions (insert rows)

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('USER.ACCESS',      'USER', 'Open the Users menu'),
  ('ROLE.ACCESS',      'ROLE', 'Open the Roles menu'),
  ('FILE.ACCESS',      'FILE', 'Open the File storage menu'),
  ('BIS.FETCH.ACCESS', 'BIS',  'Open the BIS data fetch menu');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT DISTINCT rp.role_id, n.id
FROM role_permissions rp
JOIN permissions p ON p.id = rp.permission_id AND p.code LIKE 'USER.%' AND p.code <> 'USER.ACCESS'
JOIN permissions n ON n.code = 'USER.ACCESS';

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT DISTINCT rp.role_id, n.id
FROM role_permissions rp
JOIN permissions p ON p.id = rp.permission_id AND p.code LIKE 'ROLE.%' AND p.code <> 'ROLE.ACCESS'
JOIN permissions n ON n.code = 'ROLE.ACCESS';

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT DISTINCT rp.role_id, n.id
FROM role_permissions rp
JOIN permissions p ON p.id = rp.permission_id AND p.code LIKE 'FILE.%' AND p.code <> 'FILE.ACCESS'
JOIN permissions n ON n.code = 'FILE.ACCESS';

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT DISTINCT rp.role_id, n.id
FROM role_permissions rp
JOIN permissions p ON p.id = rp.permission_id AND p.code LIKE 'BIS.FETCH.%' AND p.code <> 'BIS.FETCH.ACCESS'
JOIN permissions n ON n.code = 'BIS.FETCH.ACCESS';
