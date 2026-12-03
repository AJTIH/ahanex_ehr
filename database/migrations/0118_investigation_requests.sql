-- Investigation requests (lab, radiology, ECG ...) in the consultation. An investigation is a Procedure of the Procedure master that belongs to a
-- procedure group marked "Investigation group"; it is requested, favourited and billed exactly like a procedure (the same pending list and
-- billing), and shown in its own section of the consultation with its own rights.
--   procedure_groups.is_investigation   the switch on the group (default off)
--   consultation_procedures.kind        PROCEDURE or INVESTIGATION; each kind keeps its own line numbers
-- Rights: OPD.INVESTIGATION.VIEW / ADD / EDIT. Super admin, Admin and Doctor get them.
-- Tables: procedure_groups (add is_investigation); consultation_procedures (add kind, new unique key); permissions, role_permissions (insert rows)

ALTER TABLE procedure_groups ADD COLUMN is_investigation TINYINT(1) NOT NULL DEFAULT 0 AFTER name;

UPDATE procedure_groups SET is_investigation = 1 WHERE code IN ('LAB', 'RAD') AND is_investigation = 0;

ALTER TABLE consultation_procedures
  ADD COLUMN kind ENUM('PROCEDURE','INVESTIGATION') NOT NULL DEFAULT 'PROCEDURE' AFTER consultation_id,
  ADD CONSTRAINT uk_consultation_procedures_kind_line UNIQUE (consultation_id, kind, line_no),
  DROP INDEX uk_consultation_procedures_line;

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('OPD.INVESTIGATION.VIEW', 'OPD', 'See the investigation requests of a consultation'),
  ('OPD.INVESTIGATION.ADD',  'OPD', 'Request investigations in one''s own consultation'),
  ('OPD.INVESTIGATION.EDIT', 'OPD', 'Change or remove investigation requests already saved (while the consultation is open)');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('OPD.INVESTIGATION.VIEW', 'OPD.INVESTIGATION.ADD', 'OPD.INVESTIGATION.EDIT')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN', 'DOCTOR');
