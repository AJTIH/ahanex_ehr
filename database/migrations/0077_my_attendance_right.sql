-- 0077_my_attendance_right.sql
-- HRM attendance, slice 3: the My attendance screen (plan: doc/plan/plan-hrm-my-attendance-s3.md).
-- What/why: an employee opens HRM -> Attendance -> My attendance and sees their own punches against their duty plan. The right below only opens the MENU: the screen
--           shows the signed-in person's own record (found through users.person_id), never anyone else's, and takes no employee id from the request.
--           It is given to the administrators and the HR roles now; there is no employee role yet, so HR adds the right to the employee roles in the role editor.
-- Tables: permissions, role_permissions (insert rows)

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('HR.MYATTEND.ACCESS', 'HR', 'Open My attendance, your own punches and attendance');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r
JOIN permissions p ON p.code = 'HR.MYATTEND.ACCESS'
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN', 'HR_MANAGER', 'HR_STAFF');
