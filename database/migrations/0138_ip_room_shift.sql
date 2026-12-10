-- IP room shift (doc/plan/design-ip-room-shift.md). Moving a patient to another room at a stated date and time, with the rent repriced from that date. This
-- migration only adds the rights; the shift uses the stays (bed_allocations) and the rent lines (ip_room_charges) as they are.
-- Rights (module IP): IP.ROOMSHIFT.ACCESS (open the page), VIEW (see a patient's rooms and the rent effect; audited), ADD (shift a patient), BACKDATE.ADD (a shift
-- dated before today, which reprices charges already made). Super admin and Admin get all of them.
-- Tables: permissions, role_permissions (insert rows)

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('IP.ROOMSHIFT.ACCESS',      'IP', 'Open the Room shift page'),
  ('IP.ROOMSHIFT.VIEW',        'IP', 'See the rooms of an admitted patient and the rent effect of a shift'),
  ('IP.ROOMSHIFT.ADD',         'IP', 'Shift an admitted patient to another room'),
  ('IP.ROOMSHIFT.BACKDATE.ADD', 'IP', 'Shift a patient with a date before today (the rent from that date is repriced)');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('IP.ROOMSHIFT.ACCESS', 'IP.ROOMSHIFT.VIEW', 'IP.ROOMSHIFT.ADD', 'IP.ROOMSHIFT.BACKDATE.ADD')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
