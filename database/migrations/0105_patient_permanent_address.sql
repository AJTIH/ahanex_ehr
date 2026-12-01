-- 0105_patient_permanent_address.sql
-- Clinic, patient registration form (owner request 2026-12-01): the address on tab 1 is the PRESENT address; tab 2 asks for the PERMANENT address,
-- which starts as a copy of the present one and can be changed.
-- Needs 0087 (patient_addresses) applied first.
-- What/why: an address version row (patient_addresses; a changed address is a NEW row, the old one stops being current) now carries both addresses.
--           The existing columns (line1 .. pincode) stay the present address. The new perm_* columns hold the permanent address of the same
--           version; they are NULL for rows saved before this migration and for a patient with no address recorded (the screens then show the
--           permanent address as "same as present").
-- Tables: patient_addresses (add columns)

ALTER TABLE patient_addresses
  ADD COLUMN perm_line1    VARCHAR(150) NULL AFTER pincode,
  ADD COLUMN perm_line2    VARCHAR(150) NULL AFTER perm_line1,
  ADD COLUMN perm_city     VARCHAR(80)  NULL AFTER perm_line2,
  ADD COLUMN perm_district VARCHAR(80)  NULL AFTER perm_city,
  ADD COLUMN perm_state    VARCHAR(80)  NULL AFTER perm_district,
  ADD COLUMN perm_pincode  VARCHAR(10)  NULL AFTER perm_state;
