-- IP daily doctor visit entry (doc/plan/design-ip-visit-entry.md). A visit is a service line, so it reaches the part bill, IP billing and the slips unchanged.
--   ip_visit_categories  which procedure categories are visit categories: their procedures are the visit types. A category is switched off, never deleted.
--   ip_service_entries   procedure_id becomes optional: a direct consultation fee entered on Visit entry has no procedure (its code, name, group and
--                        category are stored on the line, as for every line).
-- Rights (module IP): IP.VISIT.ACCESS / VIEW / ADD / CANCEL.ADD and IP.VISITCAT.MANAGE (the setting). Super admin and Admin get them.
-- Tables: ip_visit_categories (create); ip_service_entries (alter); permissions, role_permissions (insert rows)

CREATE TABLE ip_visit_categories (
  id                     BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id              BIGINT UNSIGNED NOT NULL,
  procedure_category_id  BIGINT UNSIGNED NOT NULL,
  is_active              TINYINT(1)   NOT NULL DEFAULT 1,
  created_at             DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by             BIGINT UNSIGNED NOT NULL,
  updated_at             DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  updated_by             BIGINT UNSIGNED NULL,
  CONSTRAINT uk_ip_visit_categories_category UNIQUE (campus_id, procedure_category_id),
  CONSTRAINT fk_ip_visit_categories_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_ip_visit_categories_categories FOREIGN KEY (procedure_category_id) REFERENCES procedure_categories (id),
  CONSTRAINT fk_ip_visit_categories_users FOREIGN KEY (created_by) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

ALTER TABLE ip_service_entries
  MODIFY COLUMN procedure_id BIGINT UNSIGNED NULL;

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('IP.VISIT.ACCESS',     'IP', 'Open the Visit entry page'),
  ('IP.VISIT.VIEW',       'IP', 'See the doctor visits of an admitted patient'),
  ('IP.VISIT.ADD',        'IP', 'Enter a doctor visit or a consultation fee for an admitted patient'),
  ('IP.VISIT.CANCEL.ADD', 'IP', 'Cancel a doctor visit (with a reason)'),
  ('IP.VISITCAT.MANAGE',  'IP', 'Choose which procedure categories are visit categories');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('IP.VISIT.ACCESS', 'IP.VISIT.VIEW', 'IP.VISIT.ADD', 'IP.VISIT.CANCEL.ADD', 'IP.VISITCAT.MANAGE')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
