-- 0041_create_clinic_views.sql
-- What/why: MediNex Clinic (a separate application with its own database on this MySQL server) must show and link CHAMS
--           employees, departments, designations, organizations and the campus. It reads them ONLY through these views,
--           with a MySQL user that has SELECT on the views and nothing else (see database/ops/clinic_ro.sql.example).
--           The views are the contract: CHAMS may change its tables as long as these columns keep their meaning.
--           No sensitive fields are exposed (no salary, bank, government ID, medical, disciplinary, e-mail or phone).
--           An employee without a current department/designation (no open employment_assignments row) is still listed,
--           with NULL department_id / designation_id.
--           Approved design: doc/plan/design-clinic-rest-bootstrap.md (needs the user's approval before it is applied).
-- Tables: v_clinic_campuses, v_clinic_organizations, v_clinic_departments, v_clinic_designations, v_clinic_employees (create views)

CREATE OR REPLACE VIEW v_clinic_campuses AS
SELECT c.id, c.code, c.name, c.is_active
FROM campuses c;

CREATE OR REPLACE VIEW v_clinic_organizations AS
SELECT o.id, o.campus_id, o.code, o.name, o.is_active
FROM organizations o;

CREATE OR REPLACE VIEW v_clinic_departments AS
SELECT d.id, d.organization_id, d.parent_department_id, d.code, d.name, d.is_active
FROM departments d;

CREATE OR REPLACE VIEW v_clinic_designations AS
SELECT g.id, g.organization_id, g.code, g.name, g.is_active
FROM designations g;

CREATE OR REPLACE VIEW v_clinic_employees AS
SELECT e.id, e.campus_id, e.organization_id, e.employee_no, p.full_name, e.status, e.joined_on, e.left_on,
       a.department_id, a.designation_id
FROM employees e
JOIN persons p ON p.id = e.person_id
LEFT JOIN employment_assignments a ON a.id = (
  SELECT MAX(x.id) FROM employment_assignments x WHERE x.employee_id = e.id AND x.effective_to IS NULL
);
