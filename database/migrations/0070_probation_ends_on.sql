-- Probation end date, recorded as a column (HR Policy: probation days + extensions).
--   ends_on = started_on + base_days + extension_days - 1 day   (the same formula the screens always used)
-- A STORED generated column: the database keeps it right when a probation starts, is extended, or its start moves, so no insert / update code
-- can forget it, and the "probations ending soon" list can use an index. Nothing else changes; no data is rewritten.
-- Tables: employee_probations (alter)
ALTER TABLE employee_probations
  ADD COLUMN ends_on DATE GENERATED ALWAYS AS (DATE_ADD(started_on, INTERVAL (base_days + extension_days - 1) DAY)) STORED AFTER extension_note,
  ADD INDEX idx_employee_probations_ends_on (ends_on);
