-- 0085_payroll_periods_by_department.sql
-- Payroll by department (plan: doc/plan/plan-hr-payroll-by-department.md; design: doc/plan/design-hr-payroll-by-department.md sections 4.1 and 4.9).
-- What/why: a payroll run is now started per DEPARTMENT and month, not per organization and month. So the lock row (payroll_periods) and its append-only
--           history (payroll_period_events) must name the department:
--             payroll_periods          gets department_id (NOT NULL, FK departments). The UNIQUE key changes from (organization_id, period_month) to
--                                      (department_id, period_month), so two departments of one organization can each lock the same month and a second start of
--                                      the same department and month is still refused. organization_id stays on the row (the department's organization, for the
--                                      organization screens), with a plain index on (organization_id, period_month) that also keeps the organization FK indexed.
--             payroll_period_events    gets department_id (NOT NULL, FK departments) and an index (department_id, period_month, id).
--           payroll_run_lines and payroll_run_line_items are unchanged: the period gives the department.
--           Refusal first: department_id is NOT NULL and no department can be guessed for an existing row, so the migration REFUSES, before it changes anything,
--           if payroll_periods, payroll_period_events or payroll_run_lines already hold a row (the real database has none, checked 2026-11-26). It never deletes or
--           guesses data. How the refusal works: database/migrate.js and test-support/test-database.js send a whole file as one multi-statement string and the server
--           does not allow SIGNAL inside a prepared statement, so an invalid SET of the session sql_mode is the error raised. MySQL reports it as
--           "Variable 'sql_mode' can't be set to the value of 'Migration 0085 refused: ...'" and stops the file at once. When the tables are empty the same statement
--           sets sql_mode to its own current value, which changes nothing. The text has no comma on purpose: the server splits a sql_mode value at commas and
--           would report only the part before the first one.
--           Order: the new keys are added before the old unique key is dropped, and the foreign keys come after the key that supports them.
-- Tables: payroll_periods, payroll_period_events (alter)
-- Not applied until the owner has seen it (npm run db:migrate).

-- 1. Refuse if any payroll row exists (nothing has been changed yet at this point).
SET @payroll_0085_periods = (SELECT COUNT(*) FROM payroll_periods);
SET @payroll_0085_events  = (SELECT COUNT(*) FROM payroll_period_events);
SET @payroll_0085_lines   = (SELECT COUNT(*) FROM payroll_run_lines);
SET SESSION sql_mode = IF(@payroll_0085_periods + @payroll_0085_events + @payroll_0085_lines > 0,
  CONCAT('Migration 0085 refused: payroll rows already exist (periods ', @payroll_0085_periods, ' / events ', @payroll_0085_events, ' / lines ', @payroll_0085_lines,
         '). Each needs a department and none is guessed. Nothing was changed.'),
  @@SESSION.sql_mode);

-- 2. payroll_periods: the department column, then the new keys, then the foreign key, and only then drop the old unique key.
ALTER TABLE payroll_periods
  ADD COLUMN department_id BIGINT UNSIGNED NOT NULL AFTER organization_id;

ALTER TABLE payroll_periods
  ADD CONSTRAINT uk_payroll_periods_dept_month UNIQUE (department_id, period_month),
  ADD INDEX idx_payroll_periods_org_month (organization_id, period_month);

ALTER TABLE payroll_periods
  ADD CONSTRAINT fk_payroll_periods_departments FOREIGN KEY (department_id) REFERENCES departments (id);

ALTER TABLE payroll_periods
  DROP INDEX uk_payroll_periods_org_month;

-- 3. payroll_period_events: the department column, its index, then the foreign key.
ALTER TABLE payroll_period_events
  ADD COLUMN department_id BIGINT UNSIGNED NOT NULL AFTER organization_id;

ALTER TABLE payroll_period_events
  ADD INDEX idx_payroll_period_events_dept (department_id, period_month, id);

ALTER TABLE payroll_period_events
  ADD CONSTRAINT fk_payroll_period_events_departments FOREIGN KEY (department_id) REFERENCES departments (id);
