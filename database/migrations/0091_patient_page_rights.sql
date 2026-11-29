-- 0091_patient_page_rights.sql
-- Clinic, page-wise rights (owner request 2026-11-29: "each page wise rights needed").
-- What/why: until now every patient page was opened with the one Patients menu right (PATIENT.ACCESS). Each page now has its own Access right,
--           so a role can be given exactly the pages it needs (reception: the list, register, record and new visit; a doctor: the record only):
--             PATIENT.ACCESS            Patients list (and search)             - existing
--             PATIENT.REGISTER.ACCESS   Register patient page                  - new
--             PATIENT.RECORD.ACCESS     Patient record page                    - new
--             PATIENT.UPDATE.ACCESS     Edit patient page                      - new
--             VISIT.NEW.ACCESS          New visit page                         - new
--           (The Doctors, Consultation fees, Consultation settings, Numbering and the two lookup lists already have their own Access right.)
--           A page right only opens the page; what a user may DO there is still decided by the action rights (PATIENT.ADD, PATIENT.VIEW,
--           PATIENT.EDIT, VISIT.ADD ...), which the services check on the server every time.
--           Nobody loses anything: every role that holds the action right gets the page right that goes with it.
-- Tables: permissions, role_permissions (insert rows)

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('PATIENT.REGISTER.ACCESS', 'PATIENT', 'Open the Register patient page'),
  ('PATIENT.RECORD.ACCESS',   'PATIENT', 'Open the Patient record page'),
  ('PATIENT.UPDATE.ACCESS',   'PATIENT', 'Open the Edit patient page'),
  ('VISIT.NEW.ACCESS',        'VISIT',   'Open the New visit page');

-- Administrators get every page.
INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('PATIENT.REGISTER.ACCESS', 'PATIENT.RECORD.ACCESS', 'PATIENT.UPDATE.ACCESS', 'VISIT.NEW.ACCESS')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');

-- Every other role gets the page that goes with each action right it already holds (the pattern of migration 0017).
INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT rp.role_id, page.id
FROM role_permissions rp
JOIN permissions held ON held.id = rp.permission_id
JOIN permissions page ON page.code = CASE held.code
  WHEN 'PATIENT.ADD'  THEN 'PATIENT.REGISTER.ACCESS'
  WHEN 'PATIENT.VIEW' THEN 'PATIENT.RECORD.ACCESS'
  WHEN 'PATIENT.EDIT' THEN 'PATIENT.UPDATE.ACCESS'
  WHEN 'VISIT.ADD'    THEN 'VISIT.NEW.ACCESS'
END
WHERE held.code IN ('PATIENT.ADD', 'PATIENT.VIEW', 'PATIENT.EDIT', 'VISIT.ADD');
