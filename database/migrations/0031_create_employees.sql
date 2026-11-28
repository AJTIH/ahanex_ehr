-- 0031_create_employees.sql
-- M6a: the minimal employee list (doc/plan/phase-1-m6a-employee-list.md, approved 2026-11-19).
-- What/why: the Doc module needs real people to name as custodians of a document, so the smallest part of the HR
--           employee master is built first:
--             persons                 the human being (one row for life; a candidate who is hired keeps this row - rule 1)
--             employees               the employment with one of the organizations: number, joined / left, status
--             employment_assignments  department and designation, effective-dated; a change adds a row and closes the
--                                     old one, nothing is overwritten (rule 7). The current row has effective_to NULL.
--           A user account is NOT an employee: no column links the two yet (a later HR increment decides how).
--           No sensitive data here (no salary, bank, government ID, medical or disciplinary fields).
--           employee_no is issued from document_sequences (EMP0001 ...) and may be changed afterwards to the number HR
--           already uses; it stays unique within the campus.
--           employees.status is a real lifecycle (ACTIVE / LEFT), so it is `status`, not `is_active` (naming standard).
--           Rights: HR.EMPLOYEE.* (Access / View / Add / Edit), scope-aware by organization and department.
-- Tables: persons, employees, employment_assignments (create); permissions, role_permissions (insert rows)

CREATE TABLE persons (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id   BIGINT UNSIGNED NOT NULL,
  full_name   VARCHAR(150) NOT NULL,
  mobile_no   VARCHAR(20)  NULL,
  email       VARCHAR(190) NULL,
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NULL,
  updated_by  BIGINT UNSIGNED NULL,
  CONSTRAINT fk_persons_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  INDEX idx_persons_campus_name (campus_id, full_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE employees (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id       BIGINT UNSIGNED NOT NULL,
  person_id       BIGINT UNSIGNED NOT NULL,
  organization_id BIGINT UNSIGNED NOT NULL,            -- the employer among the organizations of the campus
  employee_no     VARCHAR(30)  NOT NULL,
  joined_on       DATE         NULL,
  status          ENUM('ACTIVE','LEFT') NOT NULL DEFAULT 'ACTIVE',
  left_on         DATE         NULL,
  created_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by      BIGINT UNSIGNED NULL,
  updated_by      BIGINT UNSIGNED NULL,
  CONSTRAINT uk_employees_campus_number UNIQUE (campus_id, employee_no),
  CONSTRAINT fk_employees_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_employees_persons FOREIGN KEY (person_id) REFERENCES persons (id),
  CONSTRAINT fk_employees_organizations FOREIGN KEY (organization_id) REFERENCES organizations (id),
  CONSTRAINT chk_employees_left CHECK ((status = 'LEFT') = (left_on IS NOT NULL)),
  INDEX idx_employees_organization_status (organization_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE employment_assignments (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  employee_id    BIGINT UNSIGNED NOT NULL,
  department_id  BIGINT UNSIGNED NOT NULL,
  designation_id BIGINT UNSIGNED NOT NULL,
  effective_from DATE NOT NULL,
  effective_to   DATE NULL,                             -- NULL = the current assignment
  created_at     DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by     BIGINT UNSIGNED NULL,
  CONSTRAINT fk_employment_assignments_employees FOREIGN KEY (employee_id) REFERENCES employees (id),
  CONSTRAINT fk_employment_assignments_departments FOREIGN KEY (department_id) REFERENCES departments (id),
  CONSTRAINT fk_employment_assignments_designations FOREIGN KEY (designation_id) REFERENCES designations (id),
  CONSTRAINT chk_employment_assignments_dates CHECK (effective_to IS NULL OR effective_to >= effective_from),
  INDEX idx_employment_assignments_employee (employee_id, effective_to),
  INDEX idx_employment_assignments_department (department_id, effective_to)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('HR.EMPLOYEE.ACCESS', 'HR', 'Open the Employees menu'),
  ('HR.EMPLOYEE.VIEW',   'HR', 'View employees: name, number, organization, department and designation'),
  ('HR.EMPLOYEE.ADD',    'HR', 'Add employees'),
  ('HR.EMPLOYEE.EDIT',   'HR', 'Edit employees, change their department or designation and mark them as left');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('HR.EMPLOYEE.ACCESS', 'HR.EMPLOYEE.VIEW', 'HR.EMPLOYEE.ADD', 'HR.EMPLOYEE.EDIT')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
