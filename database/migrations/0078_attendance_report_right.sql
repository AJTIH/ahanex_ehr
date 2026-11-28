-- 0078_attendance_report_right.sql
-- HRM attendance, slice 5: the Attendance report screen for HR (plan: doc/plan/plan-hrm-attendance-report-s5.md).
-- What/why: HR and management see the attendance of ANY department, child department or organization, chosen from an organization -> department picker,
--           as the team list (a month at a glance per person) and, one click away, a person's month day by day (the My attendance sheet).
--           ACCESS opens the menu (given campus-wide, like every menu right); VIEW is the data right and carries a DATA SCOPE through the role assignment:
--           campus-wide sees everyone, an ORGANIZATION assignment sees that organization, a DEPARTMENT assignment sees that department and the ones below it.
--           It is read-only and shows no pay, medical or identity data; people are shown by Emp No only.
--           Given now to SUPER_ADMIN, ADMIN, HR_MANAGER and HR_STAFF; HR can give it to other roles, with any scope, in the role editor.
-- Tables: permissions, role_permissions (insert rows)

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('HR.ATTENDREPORT.ACCESS', 'HR', 'Open the Attendance report menu'),
  ('HR.ATTENDREPORT.VIEW', 'HR', 'View the attendance of the employees of an organization or department');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r
JOIN permissions p ON p.code IN ('HR.ATTENDREPORT.ACCESS', 'HR.ATTENDREPORT.VIEW')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN', 'HR_MANAGER', 'HR_STAFF');
