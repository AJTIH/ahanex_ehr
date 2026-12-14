-- IP surgery master (doc/plan/design-ip-admission-list.md). A surgery carries four charges; entering it for an admission writes one service line per charge,
-- so it reaches the part bill, IP billing and the slips unchanged.
--   ip_surgeries         the master: code, name and the theatre, surgeon, anaesthesia and operation charges. Switched off, never deleted.
--   ip_service_entries   gains surgery_id: set on the lines of a surgery (they have no procedure and are not doctor visits).
-- Rights (module IP): IP.SURGERY.ACCESS / VIEW / ADD / EDIT. Super admin and Admin get them. Entering a surgery uses the Service entry rights.
-- Tables: ip_surgeries (create); ip_service_entries (alter); permissions, role_permissions (insert rows)

CREATE TABLE ip_surgeries (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id          BIGINT UNSIGNED NOT NULL,
  code               VARCHAR(10)   NOT NULL,
  name               VARCHAR(120)  NOT NULL,
  theatre_charge     DECIMAL(10,2) NOT NULL DEFAULT 0,
  surgeon_fee        DECIMAL(10,2) NOT NULL DEFAULT 0,
  anaesthesia_fee    DECIMAL(10,2) NOT NULL DEFAULT 0,
  operation_charge   DECIMAL(10,2) NOT NULL DEFAULT 0,
  is_active          TINYINT(1)    NOT NULL DEFAULT 1,
  created_at         DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by         BIGINT UNSIGNED NOT NULL,
  updated_at         DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  updated_by         BIGINT UNSIGNED NULL,
  CONSTRAINT uk_ip_surgeries_code UNIQUE (campus_id, code),
  CONSTRAINT uk_ip_surgeries_name UNIQUE (campus_id, name),
  CONSTRAINT fk_ip_surgeries_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_ip_surgeries_users FOREIGN KEY (created_by) REFERENCES users (id),
  CONSTRAINT chk_ip_surgeries_money CHECK (theatre_charge >= 0 AND surgeon_fee >= 0 AND anaesthesia_fee >= 0 AND operation_charge >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

ALTER TABLE ip_service_entries
  ADD COLUMN surgery_id BIGINT UNSIGNED NULL AFTER procedure_id,
  ADD CONSTRAINT fk_ip_service_entries_surgeries FOREIGN KEY (surgery_id) REFERENCES ip_surgeries (id);

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('IP.SURGERY.ACCESS', 'IP', 'Open the Surgery master page (Settings → IP settings)'),
  ('IP.SURGERY.VIEW',   'IP', 'See the surgeries and their charges'),
  ('IP.SURGERY.ADD',    'IP', 'Add a surgery with its charges'),
  ('IP.SURGERY.EDIT',   'IP', 'Change a surgery: name, charges, active or not');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('IP.SURGERY.ACCESS', 'IP.SURGERY.VIEW', 'IP.SURGERY.ADD', 'IP.SURGERY.EDIT')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
