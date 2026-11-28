-- 0044_create_employments_and_terms.sql
-- HRM Wave 2, step 2 (doc/plan/design-hrm-masters-and-numbering.md, approved 2026-11-21; plan: doc/plan/plan-hrm-wave2-employment-and-numbering.md).
-- Needs 0042 (staff_groups) and 0043 (employment_categories) applied first.
-- What/why: three levels instead of two.
--             persons       the human, one row for life (unchanged)
--             employments   NEW. One row per Emp ID: from joining until the person leaves or retires. Experience and contract
--                           history roll up here. A rehire, or a retiree on a post-retirement contract, opens a NEW employment.
--             employees     one row per Emp No = a TERM (training, probation-included contract, renewal, permanent ...). It already
--                           exists; it now says which employment and category it belongs to, when the term starts and ends, which
--                           term came before it, and why it was closed. status gains CLOSED: a closed term is not a person leaving.
--           Rules kept in the database so a race cannot break them:
--             * at most ONE active term per employment (generated column + unique key),
--             * employee_no is a plain number (BIGINT), unique per campus, issued by the system from document_sequences
--               (type EMPLOYEE); Emp ID is issued the same way (type EMP_ID),
--             * a term is CLOSED only with a reason, LEFT only with a date; an employment has an end date only with a reason.
--           employment_assignments records the ORGANIZATION too, so a transfer between organizations keeps both numbers and
--           shows in the history; employees.organization_id stays as the term's current organization.
--           Probation is a 1:1 row per term that serves one (not columns on every term): dates, extension, reviews, confirmation.
--           Existing employees/persons are test data (owner decision 2026-11-21): each becomes one employment with one Permanent
--           term; numbers are rewritten to 1..n per campus and both sequences are set to n.
-- Tables: employments, employee_probations (create); employees, employment_assignments (alter);
--         document_sequences (insert / update rows); v_clinic_employees (replace view: hide CLOSED terms)

CREATE TABLE employments (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id   BIGINT UNSIGNED NOT NULL,
  person_id   BIGINT UNSIGNED NOT NULL,
  emp_id      BIGINT UNSIGNED NOT NULL,                                -- the Emp ID, unique in the campus, issued by the system
  started_on  DATE NOT NULL,
  ended_on    DATE NULL,                                               -- NULL while the person is employed
  end_reason  ENUM('RESIGNED','TERMINATED','RETIRED','COMPLETED','ABSCONDED','DECEASED','OTHER') NULL,
  tmp_employee_id BIGINT UNSIGNED NULL,                                -- backfill helper, dropped below
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NULL,
  updated_by  BIGINT UNSIGNED NULL,
  CONSTRAINT uk_employments_campus_emp_id UNIQUE (campus_id, emp_id),
  CONSTRAINT fk_employments_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_employments_persons FOREIGN KEY (person_id) REFERENCES persons (id),
  CONSTRAINT chk_employments_end CHECK ((ended_on IS NULL) = (end_reason IS NULL)),
  INDEX idx_employments_person (person_id, ended_on)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- One employment per existing employee; Emp ID = 1..n per campus in the order the employees were created.
INSERT INTO employments (campus_id, person_id, emp_id, started_on, ended_on, end_reason, tmp_employee_id)
SELECT e.campus_id, e.person_id,
       ROW_NUMBER() OVER (PARTITION BY e.campus_id ORDER BY e.id),
       COALESCE(e.joined_on, DATE(e.created_at)),
       e.left_on,
       IF(e.left_on IS NULL, NULL, 'OTHER'),
       e.id
FROM employees e;

ALTER TABLE employees
  ADD COLUMN employment_id          BIGINT UNSIGNED NULL AFTER person_id,
  ADD COLUMN employment_category_id BIGINT UNSIGNED NULL AFTER employment_id,
  ADD COLUMN staff_group_id         BIGINT UNSIGNED NULL AFTER employment_category_id,
  ADD COLUMN term_start             DATE NULL AFTER joined_on,
  ADD COLUMN term_end               DATE NULL AFTER term_start,
  ADD COLUMN previous_employee_id   BIGINT UNSIGNED NULL AFTER term_end,
  ADD COLUMN closed_reason          ENUM('RENEWED','CONVERTED','COMPLETED') NULL AFTER left_on;

UPDATE employees e JOIN employments m ON m.tmp_employee_id = e.id SET e.employment_id = m.id;

UPDATE employees e
SET e.employment_category_id = (SELECT MIN(c.id) FROM employment_categories c WHERE c.campus_id = e.campus_id AND c.stage = 'PERMANENT'),
    e.term_start = COALESCE(e.joined_on, DATE(e.created_at));

ALTER TABLE employments DROP COLUMN tmp_employee_id;

-- Emp No: a number. Rewrite to 1..n per campus through a collision-free temporary value, then change the type in place
-- (the column keeps its name, so the clinic view v_clinic_employees stays valid).
UPDATE employees SET employee_no = CONCAT('X', id);
UPDATE employees e
JOIN (SELECT id, ROW_NUMBER() OVER (PARTITION BY campus_id ORDER BY id) AS rn FROM employees) r ON r.id = e.id
SET e.employee_no = CAST(r.rn AS CHAR);

ALTER TABLE employees
  MODIFY employee_no             BIGINT UNSIGNED NOT NULL,
  MODIFY employment_id           BIGINT UNSIGNED NOT NULL,
  MODIFY employment_category_id  BIGINT UNSIGNED NOT NULL,
  MODIFY term_start              DATE NOT NULL,
  MODIFY status                  ENUM('ACTIVE','CLOSED','LEFT') NOT NULL DEFAULT 'ACTIVE',
  DROP CHECK chk_employees_left,
  ADD CONSTRAINT chk_employees_status_dates CHECK (((status = 'LEFT') = (left_on IS NOT NULL)) AND ((status = 'CLOSED') = (closed_reason IS NOT NULL))),
  ADD CONSTRAINT fk_employees_employments FOREIGN KEY (employment_id) REFERENCES employments (id),
  ADD CONSTRAINT fk_employees_employment_categories FOREIGN KEY (employment_category_id) REFERENCES employment_categories (id),
  ADD CONSTRAINT fk_employees_staff_groups FOREIGN KEY (staff_group_id) REFERENCES staff_groups (id),
  ADD CONSTRAINT fk_employees_previous_employee FOREIGN KEY (previous_employee_id) REFERENCES employees (id),
  ADD COLUMN active_employment_id BIGINT UNSIGNED GENERATED ALWAYS AS (IF(status = 'ACTIVE', employment_id, NULL)) VIRTUAL,
  ADD CONSTRAINT uk_employees_one_active_term UNIQUE (active_employment_id),
  ADD INDEX idx_employees_employment (employment_id, term_start);

-- Transfers between organizations keep the same term; the history records where the person worked when.
ALTER TABLE employment_assignments ADD COLUMN organization_id BIGINT UNSIGNED NULL AFTER employee_id;
UPDATE employment_assignments a JOIN employees e ON e.id = a.employee_id SET a.organization_id = e.organization_id;
ALTER TABLE employment_assignments
  MODIFY organization_id BIGINT UNSIGNED NOT NULL,
  ADD CONSTRAINT fk_employment_assignments_organizations FOREIGN KEY (organization_id) REFERENCES organizations (id);

CREATE TABLE employee_probations (
  id                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  employee_id           BIGINT UNSIGNED NOT NULL,                      -- the term that serves it; at most one probation per term
  started_on            DATE NOT NULL,
  base_days             SMALLINT UNSIGNED NOT NULL,                    -- the policy length when it started (180), so a later setting change does not move it
  extension_days        SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  extension_reason      ENUM('TRAINING_PENDING','REVIEW_PENDING','ABSENCE','VERIFICATION_PENDING','OTHER') NULL,   -- why the latest extension was given (fixed list; this code is what the audit trail records)
  extension_note        VARCHAR(200) NULL,                             -- optional note on the latest extension: kept HERE (readable with HR.PROBATION.VIEW), never in the audit trail
  mid_review_done_on    DATE NULL,
  final_review_done_on  DATE NULL,
  confirmed_on          DATE NULL,
  created_at            DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at            DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by            BIGINT UNSIGNED NULL,
  updated_by            BIGINT UNSIGNED NULL,
  CONSTRAINT uk_employee_probations_employee UNIQUE (employee_id),
  CONSTRAINT fk_employee_probations_employees FOREIGN KEY (employee_id) REFERENCES employees (id),
  CONSTRAINT chk_employee_probations_extension CHECK (extension_days BETWEEN 0 AND 120)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Both series continue after the rewritten numbers (a campus with no employees gets its row on first issue).
INSERT INTO document_sequences (campus_id, document_type, sequence_year, last_number)
SELECT campus_id, 'EMP_ID', 0, COUNT(*) FROM employees GROUP BY campus_id
ON DUPLICATE KEY UPDATE last_number = VALUES(last_number);
INSERT INTO document_sequences (campus_id, document_type, sequence_year, last_number)
SELECT campus_id, 'EMPLOYEE', 0, COUNT(*) FROM employees GROUP BY campus_id
ON DUPLICATE KEY UPDATE last_number = VALUES(last_number);

-- The clinic view (0041, already applied, never edited) lists current people only: a CLOSED term (renewed or converted) is the same
-- person as the newer ACTIVE term, so showing it would list the person twice. Same columns; employee_no is now a number.
CREATE OR REPLACE VIEW v_clinic_employees AS
SELECT e.id, e.campus_id, e.organization_id, e.employee_no, p.full_name, e.status, e.joined_on, e.left_on,
       a.department_id, a.designation_id
FROM employees e
JOIN persons p ON p.id = e.person_id
LEFT JOIN employment_assignments a ON a.id = (
  SELECT MAX(x.id) FROM employment_assignments x WHERE x.employee_id = e.id AND x.effective_to IS NULL
)
WHERE e.status <> 'CLOSED';
