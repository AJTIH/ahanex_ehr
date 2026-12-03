-- Procedure requests from the consultation reach procedure billing as PENDING requests. A request is billed when a bill line is made from it:
-- bill_line_id points at that line. A request with no line, or whose bill was cancelled, is pending (so a cancelled bill puts its requests back).
-- Tables: consultation_procedures (add bill_line_id)

ALTER TABLE consultation_procedures
  ADD COLUMN bill_line_id BIGINT UNSIGNED NULL,
  ADD CONSTRAINT fk_consultation_procedures_bill_lines FOREIGN KEY (bill_line_id) REFERENCES bill_lines (id),
  ADD INDEX idx_consultation_procedures_bill_line (bill_line_id);
