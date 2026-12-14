-- Two IP settings pages get their own Access right, like every other menu: the page opens with ACCESS, and changing the setting still needs the right it
-- needed before (IP.SERVICE.POLICY.EDIT, IP.VISITCAT.MANAGE). Every role that holds that right today gets the matching ACCESS, so nobody loses a page.
-- Tables: permissions, role_permissions (insert rows)

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('IP.SERVICE.POLICY.ACCESS', 'IP', 'Open the Service entry policy page (Settings → IP settings)'),
  ('IP.VISITCAT.ACCESS',       'IP', 'Open the Visit categories page (Settings → IP settings)');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT rp.role_id, new_right.id
FROM role_permissions rp
JOIN permissions held ON held.id = rp.permission_id
JOIN permissions new_right ON (held.code = 'IP.SERVICE.POLICY.EDIT' AND new_right.code = 'IP.SERVICE.POLICY.ACCESS')
                           OR (held.code = 'IP.VISITCAT.MANAGE' AND new_right.code = 'IP.VISITCAT.ACCESS');
