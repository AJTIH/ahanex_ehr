-- Procedure group type: a group is Procedures, Investigation or Diagnostic Procedures (one choice, replacing the yes/no "Investigation group" tick).
-- The consultation has one "Investigation and Diagnosis" request card in place of the separate Investigation and Procedure cards, so the procedure requests
-- already saved on consultations are moved into it (kind PROCEDURE -> INVESTIGATION, after the investigation lines).
--   procedure_groups.group_type        PROCEDURE | INVESTIGATION | DIAGNOSTIC (default PROCEDURE)
--   procedure_groups.is_investigation  kept in step with group_type (1 only for INVESTIGATION): the IP investigation module and billing read it
-- Tables: procedure_groups (add group_type); consultation_procedures (kind change, line_no shifted)

ALTER TABLE procedure_groups
  ADD COLUMN group_type ENUM('PROCEDURE','INVESTIGATION','DIAGNOSTIC') NOT NULL DEFAULT 'PROCEDURE' AFTER is_investigation;

UPDATE procedure_groups SET group_type = 'INVESTIGATION' WHERE is_investigation = 1;

-- line_no + 1000 keeps the unique key (consultation_id, kind, line_no) free of clashes; the next save renumbers the lines 1, 2, 3 ...
UPDATE consultation_procedures SET kind = 'INVESTIGATION', line_no = line_no + 1000 WHERE kind = 'PROCEDURE';
