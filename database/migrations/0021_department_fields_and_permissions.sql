-- 0021_department_fields_and_permissions.sql
-- What/why: M2 slice 1 - the Departments master (Settings & Master -> Organisation).
--           1. departments gets three optional fields requested by the product owner on 2026-11-08:
--                description   what the department does (free text)
--                cost_centre   finance cost-centre code (free text; the finance rules are not defined yet, so no lookup)
--                head_user_id  the department head, a LOGIN USER for now (users.id). Employees do not exist until M6, so
--                              this cannot point at a person yet; M6 can add a person link next to it. See open-questions.md.
--           2. the Departments permissions (Access = open the menu, View, Add, Edit; departments are deactivated, never
--              deleted, so there is no Delete right). Given to the Super Administrator and Administrator for the whole campus;
--              the Viewer gets Access + View only. Custom roles get nothing until an administrator grants it.
-- Tables: departments (ADD COLUMN x3, FK, index), permissions (insert rows), role_permissions (insert rows)

ALTER TABLE departments
  ADD COLUMN description  VARCHAR(255) NULL AFTER name,
  ADD COLUMN cost_centre  VARCHAR(30)  NULL AFTER description,
  ADD COLUMN head_user_id BIGINT UNSIGNED NULL AFTER cost_centre,
  ADD CONSTRAINT fk_departments_head_user FOREIGN KEY (head_user_id) REFERENCES users (id),
  ADD INDEX idx_departments_head_user (head_user_id);

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('DEPARTMENT.ACCESS', 'ORG', 'Open the Departments menu'),
  ('DEPARTMENT.VIEW',   'ORG', 'View departments'),
  ('DEPARTMENT.ADD',    'ORG', 'Create departments'),
  ('DEPARTMENT.EDIT',   'ORG', 'Edit, move and deactivate departments');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('DEPARTMENT.ACCESS', 'DEPARTMENT.VIEW', 'DEPARTMENT.ADD', 'DEPARTMENT.EDIT')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('DEPARTMENT.ACCESS', 'DEPARTMENT.VIEW')
WHERE r.code = 'VIEWER';
