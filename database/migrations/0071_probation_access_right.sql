-- The left-menu entry "Probation confirmation" (HRM) needs its own menu right, like every other menu (HR.PROBATION.ACCESS).
-- Every role that can already view probations (HR.PROBATION.VIEW) gets the menu, so nobody who could see the list before loses it and
-- nobody gains data they could not see: the list itself is still cut by HR.PROBATION.VIEW and the user's data scope in the service.
-- Tables: permissions, role_permissions (insert rows)
INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('HR.PROBATION.ACCESS', 'HR', 'Open the Probation confirmation menu');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT rp.role_id, access.id
  FROM role_permissions rp
  JOIN permissions viewed ON viewed.id = rp.permission_id AND viewed.code = 'HR.PROBATION.VIEW'
  JOIN permissions access ON access.code = 'HR.PROBATION.ACCESS';
