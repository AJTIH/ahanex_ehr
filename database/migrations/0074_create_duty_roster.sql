-- 0074_create_duty_roster.sql
-- HRM duty roster, slice 1 (design: doc/plan/design-hrm-shift-roster.md; plan: doc/plan/plan-hrm-duty-roster.md, "your recommendation, with draft and publish" 2026-11-25).
-- What/why: the planned duty code (a shift) per employee per day, drafted and published per department and month, with the rights and roles
--           that decide who may plan and who may publish.
--             roster_periods         one row per department and month: DRAFT / PUBLISHED. updated_at is the optimistic-concurrency token. The lock
--                                    (hr.attendance_lock_day / hr.attendance_lock_time of the NEXT month) is computed, never stored.
--             roster_entries         the current plan: one live row per employment, date and slot. This slice writes slot 1 only (slot_no is the
--                                    room for double shifts later). department_id / organization_id / employee_id are snapshots of the assignment
--                                    and the term live on that date.
--             roster_entry_history   append-only (no updated_at, never updated or deleted): the "as published" baseline and every change made
--                                    after publish.
--             rights                 HR.ROSTER.ACCESS / VIEW / EDIT / PUBLISH, given to SUPER_ADMIN and ADMIN; HR_MANAGER gets ACCESS / VIEW / EDIT.
--             roles                  ROSTER_HEAD (department head: edits and publishes) and ROSTER_INCHARGE (edits, cannot publish). Their scope is
--                                    the DEPARTMENT scope of the assignment made on the Users screen; departments.head_user_id gives no right.
-- Tables: roster_periods, roster_entries, roster_entry_history (create); permissions, roles, role_permissions (insert rows)

CREATE TABLE roster_periods (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id          BIGINT UNSIGNED NOT NULL,
  department_id      BIGINT UNSIGNED NOT NULL,
  period_month       DATE NOT NULL,                                -- always the 1st of the month
  status             ENUM('DRAFT','PUBLISHED') NOT NULL DEFAULT 'DRAFT',
  published_at       DATETIME(3) NULL,
  published_by       BIGINT UNSIGNED NULL,
  first_published_at DATETIME(3) NULL,
  entry_count        INT UNSIGNED NOT NULL DEFAULT 0,              -- kept by the roster service, for lists
  created_at         DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at         DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by         BIGINT UNSIGNED NULL,
  updated_by         BIGINT UNSIGNED NULL,
  CONSTRAINT uk_roster_periods_department_month UNIQUE (department_id, period_month),
  CONSTRAINT fk_roster_periods_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_roster_periods_departments FOREIGN KEY (department_id) REFERENCES departments (id),
  CONSTRAINT fk_roster_periods_published_by FOREIGN KEY (published_by) REFERENCES users (id),
  CONSTRAINT fk_roster_periods_created_by FOREIGN KEY (created_by) REFERENCES users (id),
  CONSTRAINT fk_roster_periods_updated_by FOREIGN KEY (updated_by) REFERENCES users (id),
  CONSTRAINT chk_roster_periods_first_day CHECK (DAYOFMONTH(period_month) = 1),
  INDEX idx_roster_periods_campus_month (campus_id, period_month, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE roster_entries (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id       BIGINT UNSIGNED NOT NULL,
  period_id       BIGINT UNSIGNED NOT NULL,
  employment_id   BIGINT UNSIGNED NOT NULL,
  employee_id     BIGINT UNSIGNED NOT NULL,                        -- the term live on roster_date
  department_id   BIGINT UNSIGNED NOT NULL,                        -- the department of the assignment on roster_date
  organization_id BIGINT UNSIGNED NOT NULL,
  roster_date     DATE NOT NULL,
  slot_no         TINYINT UNSIGNED NOT NULL DEFAULT 1,
  shift_id        BIGINT UNSIGNED NOT NULL,
  source          ENUM('MANUAL','COPY') NOT NULL DEFAULT 'MANUAL',
  created_at      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by      BIGINT UNSIGNED NULL,
  updated_by      BIGINT UNSIGNED NULL,
  CONSTRAINT uk_roster_entries_slot UNIQUE (employment_id, roster_date, slot_no),
  CONSTRAINT fk_roster_entries_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_roster_entries_periods FOREIGN KEY (period_id) REFERENCES roster_periods (id),
  CONSTRAINT fk_roster_entries_employments FOREIGN KEY (employment_id) REFERENCES employments (id),
  CONSTRAINT fk_roster_entries_employees FOREIGN KEY (employee_id) REFERENCES employees (id),
  CONSTRAINT fk_roster_entries_departments FOREIGN KEY (department_id) REFERENCES departments (id),
  CONSTRAINT fk_roster_entries_organizations FOREIGN KEY (organization_id) REFERENCES organizations (id),
  CONSTRAINT fk_roster_entries_shifts FOREIGN KEY (shift_id) REFERENCES shifts (id),
  CONSTRAINT chk_roster_entries_slot CHECK (slot_no BETWEEN 1 AND 9),
  INDEX idx_roster_entries_department_date (department_id, roster_date),
  INDEX idx_roster_entries_period (period_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE roster_entry_history (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id     BIGINT UNSIGNED NOT NULL,
  employment_id BIGINT UNSIGNED NOT NULL,
  roster_date   DATE NOT NULL,
  slot_no       TINYINT UNSIGNED NOT NULL DEFAULT 1,
  department_id BIGINT UNSIGNED NOT NULL,
  period_id     BIGINT UNSIGNED NOT NULL,
  change_kind   ENUM('PUBLISHED','CHANGED','ADDED','CLEARED') NOT NULL,
  old_shift_id  BIGINT UNSIGNED NULL,
  new_shift_id  BIGINT UNSIGNED NULL,
  batch_id      CHAR(36) NOT NULL,                                 -- one save / publish / copy = one batch
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by    BIGINT UNSIGNED NULL,
  CONSTRAINT fk_roster_history_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_roster_history_employments FOREIGN KEY (employment_id) REFERENCES employments (id),
  CONSTRAINT fk_roster_history_departments FOREIGN KEY (department_id) REFERENCES departments (id),
  CONSTRAINT fk_roster_history_periods FOREIGN KEY (period_id) REFERENCES roster_periods (id),
  CONSTRAINT fk_roster_history_old_shift FOREIGN KEY (old_shift_id) REFERENCES shifts (id),
  CONSTRAINT fk_roster_history_new_shift FOREIGN KEY (new_shift_id) REFERENCES shifts (id),
  INDEX idx_roster_history_employment_date (employment_id, roster_date),
  INDEX idx_roster_history_period (period_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('HR.ROSTER.ACCESS',  'HR', 'Open the Duty roster menu'),
  ('HR.ROSTER.VIEW',    'HR', 'View duty rosters in your data scope'),
  ('HR.ROSTER.EDIT',    'HR', 'Plan and change the duty plan in your data scope (draft, and before the month locks)'),
  ('HR.ROSTER.PUBLISH', 'HR', 'Publish a department''s monthly roster');

INSERT IGNORE INTO roles (code, name, description, is_system) VALUES
  ('ROSTER_HEAD',     'Roster head',     'Department head: plans and publishes the department''s duty roster', 0),
  ('ROSTER_INCHARGE', 'Roster incharge', 'Plans the department''s duty roster; cannot publish', 0);

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r
JOIN permissions p ON p.code IN ('HR.ROSTER.ACCESS', 'HR.ROSTER.VIEW', 'HR.ROSTER.EDIT', 'HR.ROSTER.PUBLISH')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN', 'ROSTER_HEAD');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r
JOIN permissions p ON p.code IN ('HR.ROSTER.ACCESS', 'HR.ROSTER.VIEW', 'HR.ROSTER.EDIT')
WHERE r.code IN ('ROSTER_INCHARGE', 'HR_MANAGER');
