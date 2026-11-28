-- 0009_create_file_settings.sql
-- What/why: administrator-set options for the file engine, editable from Settings -> File storage instead of
--           .env: where files are stored (driver, SFTP host/port/base folder, local folder) and whether viewing,
--           downloading and deleting are allowed. Secrets (SFTP password, host-key pin, encryption key) are NOT
--           stored here — they stay in .env. Approved by the product owner on 2026-10-21.
--           `purpose` = '*' is the global value used by every module; a module (e.g. the Document module) can later
--           add its own row with its purpose code to override the global one WITHOUT another migration.
--           The column is NOT NULL ('*' instead of NULL) because a nullable column in a unique key allows
--           duplicates (database-standard 5.9). Every change is audited by the service in the same transaction.
-- Tables: file_settings

CREATE TABLE file_settings (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  setting_key   VARCHAR(40)  NOT NULL,                 -- view.enabled, download.enabled, delete.enabled, storage.*
  purpose       VARCHAR(40)  NOT NULL DEFAULT '*',     -- '*' = global; otherwise a registered file purpose
  setting_value VARCHAR(500) NOT NULL,
  updated_by    BIGINT UNSIGNED NULL,
  updated_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT uk_file_settings_key_purpose UNIQUE (setting_key, purpose),
  CONSTRAINT fk_file_settings_users FOREIGN KEY (updated_by) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
