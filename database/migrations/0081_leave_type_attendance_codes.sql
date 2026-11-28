-- 0081_leave_type_attendance_codes.sql
-- HRM leave on the attendance sheets, release LR3 (plan: doc/plan/plan-hrm-leave-attendance-codes-lr3.md).
-- What/why: a day of approved leave reads as HR's leave code (CL, EL, SL, HCL, HDCL ...) on My attendance, Team attendance and the Attendance report. Which code a
--           leave type shows is a setting HR can change on the Leave types screen, not a constant in the program. Three optional codes per leave type:
--             attendance_code         a full day of this leave
--             half_day_code           half a day of this leave, the person worked the other half (punches)
--             half_day_no_punch_code  half a day of this leave and no punch at all
--           A code left empty falls back to the leave type's own code (conference CNFL, special leave SLP / SLW ...).
--           The values below are HR's code list (2026-11-25); they are filled ONLY for a type whose three codes are all still empty, so an edit is never overwritten.
-- Tables: leave_types (add 3 columns, fill codes for the policy's types)
-- Not applied until the owner has seen it (npm run db:migrate).

ALTER TABLE leave_types
  ADD COLUMN attendance_code        VARCHAR(8) NULL AFTER requires_director,
  ADD COLUMN half_day_code          VARCHAR(8) NULL AFTER attendance_code,
  ADD COLUMN half_day_no_punch_code VARCHAR(8) NULL AFTER half_day_code;

UPDATE leave_types SET attendance_code = 'CL',   half_day_code = 'HCL', half_day_no_punch_code = 'HDCL' WHERE code = 'CL'  AND attendance_code IS NULL AND half_day_code IS NULL AND half_day_no_punch_code IS NULL;
UPDATE leave_types SET attendance_code = 'EL',   half_day_code = 'EL',  half_day_no_punch_code = 'EL'   WHERE code = 'AL'  AND attendance_code IS NULL AND half_day_code IS NULL AND half_day_no_punch_code IS NULL;
UPDATE leave_types SET attendance_code = 'SL',   half_day_code = 'HSL', half_day_no_punch_code = 'HDSL' WHERE code = 'SL'  AND attendance_code IS NULL AND half_day_code IS NULL AND half_day_no_punch_code IS NULL;
UPDATE leave_types SET attendance_code = 'LWP',  half_day_code = 'HD',  half_day_no_punch_code = 'HD'   WHERE code = 'LWP' AND attendance_code IS NULL AND half_day_code IS NULL AND half_day_no_punch_code IS NULL;
UPDATE leave_types SET attendance_code = 'ML'                                                              WHERE code = 'ML'  AND attendance_code IS NULL AND half_day_code IS NULL AND half_day_no_punch_code IS NULL;
UPDATE leave_types SET attendance_code = 'ESI'                                                             WHERE code = 'ESI' AND attendance_code IS NULL AND half_day_code IS NULL AND half_day_no_punch_code IS NULL;
UPDATE leave_types SET attendance_code = 'COFF'                                                            WHERE code = 'CO'  AND attendance_code IS NULL AND half_day_code IS NULL AND half_day_no_punch_code IS NULL;
