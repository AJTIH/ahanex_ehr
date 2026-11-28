-- 0073_create_leave_balance_ledger.sql
-- HRM leave credits and balances (doc/plan/design-hrm-leave-credits-and-balances.md, approved by the owner 2026-11-25; plan: doc/plan/plan-hrm-leave-credits-and-balances.md).
-- What/why: the append-only ledger that holds every employee's leave balance (balance = sum of days), the per-leave-type "year basis",
--           the five policy settings that drive crediting, and the four rights of the new Leave balances menu.
--             leave_balance_entries  one row per credit, debit, reversal, lapse, carry-forward, opening balance or adjustment. Never updated or
--                                    deleted (no updated_at): a correction is a new row. days is signed (credits positive, debits negative).
--                                    credit_key makes a scheduled credit idempotent: the same (employment, leave type, kind, key) can exist once, so
--                                    a second HR user pressing Post at the same time inserts nothing. NULL keys (adjustments, debits) never collide.
--                                    OPENING and ADJUSTMENT rows must carry a note (the reason).
--             leave_types.year_basis COMMON_DATE = everyone's leave year ends on hr.leave_common_year_end; SERVICE_YEAR = the year runs from the
--                                    employee's joining date. Annual leave (AL) is SERVICE_YEAR, every other type COMMON_DATE.
--             app_settings           hr.leave_accrual_start_date, hr.leave_common_year_end, hr.leave_category_change_year, hr.leave_category_change_balance,
--                                    hr.leave_first_credit, with the spec defaults (INSERT IGNORE: an edited value survives).
--             rights                 HR.LEAVE.ACCESS / VIEW / PROCESS / ADJUST, given to SUPER_ADMIN and ADMIN only.
-- Tables: leave_balance_entries (create); leave_types (ADD COLUMN year_basis, NOT NULL DEFAULT 'COMMON_DATE'); app_settings, permissions, role_permissions (insert rows)

CREATE TABLE leave_balance_entries (
  id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id            BIGINT UNSIGNED NOT NULL,
  employment_id        BIGINT UNSIGNED NOT NULL,
  leave_type_id        BIGINT UNSIGNED NOT NULL,
  cycle_start          DATE NULL,                                -- first day of the leave year the entry belongs to
  entry_kind           ENUM('OPENING','CREDIT','DEBIT','REVERSAL','LAPSE','CARRY_FORWARD','ADJUSTMENT') NOT NULL,
  days                 DECIMAL(5,1) NOT NULL,                    -- signed
  effective_on         DATE NOT NULL,
  credit_key           VARCHAR(40) NULL,                         -- idempotency key of a scheduled credit; NULL for manual rows
  reverses_entry_id    BIGINT UNSIGNED NULL,
  leave_application_id BIGINT UNSIGNED NULL,                     -- no FK: leave applications do not exist yet
  note                 VARCHAR(200) NULL,
  created_at           DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by           BIGINT UNSIGNED NULL,
  CONSTRAINT uk_leave_entries_key UNIQUE (employment_id, leave_type_id, entry_kind, credit_key),
  CONSTRAINT fk_leave_entries_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_leave_entries_employments FOREIGN KEY (employment_id) REFERENCES employments (id),
  CONSTRAINT fk_leave_entries_leave_types FOREIGN KEY (leave_type_id) REFERENCES leave_types (id),
  CONSTRAINT fk_leave_entries_reverses FOREIGN KEY (reverses_entry_id) REFERENCES leave_balance_entries (id),
  CONSTRAINT chk_leave_entries_days CHECK (days <> 0),
  CONSTRAINT chk_leave_entries_note CHECK (entry_kind NOT IN ('OPENING','ADJUSTMENT') OR note IS NOT NULL),
  INDEX idx_leave_entries_balance (employment_id, leave_type_id, effective_on)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

ALTER TABLE leave_types
  ADD COLUMN year_basis ENUM('COMMON_DATE','SERVICE_YEAR') NOT NULL DEFAULT 'COMMON_DATE' AFTER doctors_only;

UPDATE leave_types SET year_basis = 'SERVICE_YEAR' WHERE code = 'AL';

INSERT IGNORE INTO app_settings (setting_key, setting_value) VALUES
  ('hr.leave_accrual_start_date', '2027-01-01'),
  ('hr.leave_common_year_end', '12-31'),
  ('hr.leave_category_change_year', 'RESTART'),
  ('hr.leave_category_change_balance', 'HR_DECIDES'),
  ('hr.leave_first_credit', 'JOINING_DAY');

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('HR.LEAVE.ACCESS',  'HR', 'Open the Leave balances menu'),
  ('HR.LEAVE.VIEW',    'HR', 'View leave balances and the ledger in scope'),
  ('HR.LEAVE.PROCESS', 'HR', 'Run leave credit processing'),
  ('HR.LEAVE.ADJUST',  'HR', 'Post opening balances, adjustments, carry-forward and lapse');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('HR.LEAVE.ACCESS', 'HR.LEAVE.VIEW', 'HR.LEAVE.PROCESS', 'HR.LEAVE.ADJUST')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
