-- 0045_create_legacy_employee_numbers.sql
-- HRM employee import (doc/plan/plan-hrm-employee-import.md, Task 3).
-- What/why: InteliQo overwrote a person's em_no at every change, so a person has had several numbers over time and the daily data
--           (punches, duty plans, wages, leave) was written under whichever number was in force. This table records EVERY number a
--           person ever had in InteliQo, and the CHAMS term it became, so later imports (attendance, duty plans, wages) can attach
--           each old row to the right term by date. A number that could not be placed on a term (the evidence is incomplete) is kept
--           with employee_id NULL and the reason in `evidence`, for HR to resolve; it is never dropped.
--           Holds no personal data: only numbers, dates and a short reason.
-- Tables: legacy_employee_numbers (create)

CREATE TABLE legacy_employee_numbers (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id     BIGINT UNSIGNED NOT NULL,
  legacy_em_id  BIGINT UNSIGNED NOT NULL,                       -- InteliQo em_id = the CHAMS Emp ID
  legacy_em_no  BIGINT UNSIGNED NOT NULL,                       -- a number this person held in InteliQo
  employee_id   BIGINT UNSIGNED NULL,                           -- the CHAMS term it became; NULL = could not be placed
  first_seen    DATE NULL,
  last_seen     DATE NULL,
  evidence      VARCHAR(120) NOT NULL,                          -- where the number was seen (contract, log, punch_master ...) or why it is unplaced
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT uk_legacy_employee_numbers_person_no UNIQUE (campus_id, legacy_em_id, legacy_em_no),
  CONSTRAINT fk_legacy_employee_numbers_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_legacy_employee_numbers_employees FOREIGN KEY (employee_id) REFERENCES employees (id),
  INDEX idx_legacy_employee_numbers_no (campus_id, legacy_em_no),
  INDEX idx_legacy_employee_numbers_employee (employee_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
