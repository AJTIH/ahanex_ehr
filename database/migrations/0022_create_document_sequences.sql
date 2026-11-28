-- 0022_create_document_sequences.sql
-- What/why: the shared number generator (CLAUDE.md rule 11; database-standard section 5.8). One row per
--           (campus, document type, year) holds the last number issued. The owner service locks the row with
--           SELECT ... FOR UPDATE inside the caller's transaction, adds one and commits, so two people saving at once
--           never get the same number and nobody uses MAX()+1.
--           First user: the auto-generated master codes (DEP0001, DEP0002 ...). sequence_year is 0 for numbers that
--           never restart (master codes); a yearly document type (TSK-2026-000001) uses the calendar year.
-- Tables: document_sequences (new)

CREATE TABLE document_sequences (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id     BIGINT UNSIGNED NOT NULL,
  document_type VARCHAR(40)  NOT NULL,                       -- e.g. DEPARTMENT, DESIGNATION, BUILDING
  sequence_year SMALLINT UNSIGNED NOT NULL DEFAULT 0,        -- 0 = never restarts
  last_number   BIGINT UNSIGNED NOT NULL DEFAULT 0,
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT uk_document_sequences_scope UNIQUE (campus_id, document_type, sequence_year),
  CONSTRAINT fk_document_sequences_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
