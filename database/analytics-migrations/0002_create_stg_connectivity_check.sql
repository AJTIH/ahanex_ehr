-- 0002_create_stg_connectivity_check.sql  (BIS analytics database)
-- What/why: target table of the built-in "connectivity-check" dataset — the latest check (replaced on every fetch), proving the whole
--           Oracle -> MySQL pipeline (read-only SELECT FROM DUAL) works before real EHR tables are mapped.
-- Tables: stg_connectivity_check

CREATE TABLE stg_connectivity_check (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  checked_at     DATETIME NOT NULL,                     -- Oracle SYSDATE (source-local)
  source_db_name VARCHAR(60) NULL,
  loaded_at      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
