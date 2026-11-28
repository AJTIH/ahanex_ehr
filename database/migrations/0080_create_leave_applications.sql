-- 0080_create_leave_applications.sql
-- HRM leave requests, release LR1 (plan: doc/plan/plan-hrm-leave-requests-lr1.md; design: doc/plan/design-hrm-leave-requests-and-approval.md).
-- What/why: employees apply for leave, the head of department / HR / Director approve it in the approvals inbox, and HR's approval debits the leave ledger.
--             leave_applications      one application: employee, leave type, dates, session, days, status, rule flags, and the approval request it started.
--                                     The status is the current state; its history is the approval actions and audit_events.
--             leave_application_days  one row per calendar day of the range (leave, half leave, holiday, weekly off, off) with the leave type AFTER the
--                                     casual-to-annual conversion. active_employment_id makes the database refuse two live leaves on one day for one employment
--                                     (a rejected / withdrawn / cancelled application sets is_active = 0, which frees its days).
--             leave_types             exempt_from_day_limits (not counted and not limited by the max-consecutive / director / 30-day rules) and requires_director
--                                     (the Director always decides); set for the policy's types below.
--             app_settings            three ON/OFF switches for the day-limit rules (default on); the numbers already exist (hr.leave_*).
--             rights                  HR.MYLEAVE.ACCESS (menu of the My leave page; the page shows the signed-in person's own record through users.person_id),
--                                     HR.LEAVE.APPLY (apply on behalf of an employee in scope), HR.LEAVE.CANCEL (cancel an approved leave after it started).
--             roles                   EMPLOYEE (My leave + My attendance menus + the approvals inbox, which shows only what is waiting for the person: a head of
--                                     department approves through it). HR gives it to employee logins; nothing assigns it automatically.
--             leave_entitlements      "Allowed - no quota" rows (NONE, 0 days) of ESI, special leave with pay and without pay for every employment category, so
--                                     those types pass "the category has an entitlement row"; HR can change them on Leave by category.
-- Tables: leave_applications, leave_application_days (create); leave_types (add 2 columns, set 5 rows); app_settings, permissions, roles, role_permissions,
--         leave_entitlements (insert rows)
-- Not applied until the owner has seen it (npm run db:migrate).

CREATE TABLE leave_applications (
  id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id            BIGINT UNSIGNED NOT NULL,
  application_no       BIGINT UNSIGNED NOT NULL,                 -- from document_sequences (type LEAVE, restarts each year); shown LV-<application_year>-<6 digits>
  application_year     SMALLINT UNSIGNED NOT NULL,               -- the campus year the number was issued in (the number alone repeats every year)
  employment_id        BIGINT UNSIGNED NOT NULL,
  employee_id          BIGINT UNSIGNED NOT NULL,                 -- the employee term at submission (the approval engine's subject_employee_id)
  organization_id      BIGINT UNSIGNED NOT NULL,                 -- snapshot on the first leave day
  department_id        BIGINT UNSIGNED NULL,                     -- snapshot on the first leave day: scope and the head who approves
  leave_type_id        BIGINT UNSIGNED NOT NULL,                 -- the type applied for (a day's type after conversion is on leave_application_days)
  from_date            DATE NOT NULL,
  to_date              DATE NOT NULL,
  session              ENUM('FULL','FIRST_HALF','SECOND_HALF') NOT NULL DEFAULT 'FULL',
  leave_days           DECIMAL(5,1) NOT NULL,
  reason               VARCHAR(500) NOT NULL,
  sanction_note        VARCHAR(200) NULL,                        -- who sanctioned a past-dated (emergency) leave by phone, and when
  status               ENUM('PENDING','APPROVED','REJECTED','RETURNED','WITHDRAWN','CANCELLED') NOT NULL DEFAULT 'PENDING',
  needs_director       TINYINT(1) NOT NULL DEFAULT 0,
  rule_flags           VARCHAR(200) NOT NULL DEFAULT '',         -- comma-separated: LATE, PROVISIONAL, OVER_DIRECTOR_DAYS, DIRECTOR_TYPE, OVER_WINDOW, ROSTER_MISSING, CERTIFICATE_REQUIRED
  approval_request_id  BIGINT UNSIGNED NULL,                     -- no FK: set after the request is started in the same transaction
  applied_by           BIGINT UNSIGNED NOT NULL,
  submitted_at         DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  decided_at           DATETIME(3) NULL,
  cancelled_at         DATETIME(3) NULL,
  cancelled_by         BIGINT UNSIGNED NULL,
  cancel_reason        VARCHAR(200) NULL,
  created_at           DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at           DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT uk_leave_applications_number UNIQUE (campus_id, application_year, application_no),
  CONSTRAINT fk_leave_applications_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_leave_applications_employments FOREIGN KEY (employment_id) REFERENCES employments (id),
  CONSTRAINT fk_leave_applications_employees FOREIGN KEY (employee_id) REFERENCES employees (id),
  CONSTRAINT fk_leave_applications_leave_types FOREIGN KEY (leave_type_id) REFERENCES leave_types (id),
  CONSTRAINT fk_leave_applications_applied_by FOREIGN KEY (applied_by) REFERENCES users (id),
  CONSTRAINT fk_leave_applications_cancelled_by FOREIGN KEY (cancelled_by) REFERENCES users (id),
  CONSTRAINT chk_leave_applications_dates CHECK (to_date >= from_date),
  INDEX idx_leave_applications_employment (employment_id, from_date),
  INDEX idx_leave_applications_status (campus_id, status, from_date),
  INDEX idx_leave_applications_scope (campus_id, organization_id, department_id, from_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE leave_application_days (
  id                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  application_id        BIGINT UNSIGNED NOT NULL,
  employment_id         BIGINT UNSIGNED NOT NULL,
  leave_date            DATE NOT NULL,
  day_kind              ENUM('LEAVE','HALF_LEAVE','HOLIDAY','WEEKLY_OFF','OFF') NOT NULL,
  leave_type_id         BIGINT UNSIGNED NULL,                    -- after conversion; NULL on a holiday / weekly off / off day
  days                  DECIMAL(2,1) NOT NULL,                   -- 1.0, 0.5 or 0.0
  holiday_id            BIGINT UNSIGNED NULL,
  roster_shift_id       BIGINT UNSIGNED NULL,
  unrostered            TINYINT(1) NOT NULL DEFAULT 0,           -- no published roster entry: counted as a leave day, the approvers confirm
  counts_for_weekly_off TINYINT(1) NOT NULL DEFAULT 0,           -- kept for the later attendance / weekly-off rules
  is_active             TINYINT(1) NOT NULL DEFAULT 1,
  active_employment_id  BIGINT UNSIGNED GENERATED ALWAYS AS (IF(is_active = 1, employment_id, NULL)) STORED,
  CONSTRAINT uk_leave_application_days_live UNIQUE (active_employment_id, leave_date),
  CONSTRAINT uk_leave_application_days_day UNIQUE (application_id, leave_date),
  CONSTRAINT fk_leave_application_days_applications FOREIGN KEY (application_id) REFERENCES leave_applications (id),
  CONSTRAINT fk_leave_application_days_employments FOREIGN KEY (employment_id) REFERENCES employments (id),
  CONSTRAINT fk_leave_application_days_leave_types FOREIGN KEY (leave_type_id) REFERENCES leave_types (id),
  INDEX idx_leave_application_days_date (employment_id, leave_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

ALTER TABLE leave_types
  ADD COLUMN exempt_from_day_limits TINYINT(1) NOT NULL DEFAULT 0 AFTER year_basis,
  ADD COLUMN requires_director      TINYINT(1) NOT NULL DEFAULT 0 AFTER exempt_from_day_limits;

UPDATE leave_types SET exempt_from_day_limits = 1 WHERE code IN ('ML', 'CNFL', 'ESI', 'SLP', 'SLW');
UPDATE leave_types SET requires_director = 1 WHERE code IN ('ESI', 'SLP', 'SLW');

INSERT IGNORE INTO app_settings (setting_key, setting_value) VALUES
  ('hr.leave_max_consecutive_rule_enabled', '1'),
  ('hr.leave_director_rule_enabled', '1'),
  ('hr.leave_window_rule_enabled', '1');

INSERT IGNORE INTO leave_entitlements (leave_type_id, employment_category_id, days_per_year, credit_mode, min_service_months, max_balance, lapses_at_year_end, excludes_esi, note)
SELECT lt.id, ec.id, 0, 'NONE', 0, NULL, 0, 0, 'Allowed - no quota'
FROM leave_types lt
JOIN employment_categories ec ON ec.campus_id = lt.campus_id
WHERE lt.code IN ('ESI', 'SLP', 'SLW');

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('HR.MYLEAVE.ACCESS', 'HR', 'Open My leave, apply for your own leave and see your applications'),
  ('HR.LEAVE.APPLY',    'HR', 'Apply for leave on behalf of an employee in scope'),
  ('HR.LEAVE.CANCEL',   'HR', 'Cancel an approved leave after it has started');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r
JOIN permissions p ON p.code IN ('HR.MYLEAVE.ACCESS', 'HR.LEAVE.APPLY', 'HR.LEAVE.CANCEL')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN', 'HR_MANAGER');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r
JOIN permissions p ON p.code IN ('HR.LEAVE.ACCESS', 'HR.LEAVE.VIEW')
WHERE r.code = 'HR_MANAGER';

INSERT INTO roles (code, name, description, is_system)
SELECT 'EMPLOYEE', 'Employee', 'Every employee login: My leave and My attendance (own record only)', 0
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM roles WHERE code = 'EMPLOYEE');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r
JOIN permissions p ON p.code IN ('HR.MYLEAVE.ACCESS', 'HR.MYATTEND.ACCESS', 'APPROVAL_INBOX.ACCESS')
WHERE r.code = 'EMPLOYEE';
