-- 0046_create_seniority_levels.sql
-- Seniority levels on designations (doc/plan/design-seniority-levels.md, approved 2026-11-22; plan: doc/plan/plan-seniority-levels.md).
-- What/why: a designation was only a name, so nothing could say one outranks another. A rule such as "assign to everyone at
--           Assistant Manager level or above" needs a comparable seniority.
--             seniority_levels        an editable campus-wide list: a name and a rank (higher = more senior). The rank column is
--                                     level_rank because RANK is a reserved word in MySQL 8. Ranks are unique per campus so
--                                     "above" is always clear; the seed steps by 10 so a level can be inserted between two others.
--             designations            gets an OPTIONAL seniority_level_id. NULL = no level = not senior wherever ranks are compared.
--                                     Existing designations are NOT guessed: HR sets their levels.
--             rights                  HR.SENIORITY.ACCESS|VIEW|ADD|EDIT for SUPER_ADMIN and ADMIN (setting a designation's level
--                                     needs only DESIGNATION.EDIT).
--           Existing campuses get the seven starting levels here; a new database gets them from database/seed.js (same rows).
-- Tables: seniority_levels (create); designations (alter); permissions, role_permissions (insert rows)

CREATE TABLE seniority_levels (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id   BIGINT UNSIGNED NOT NULL,
  name        VARCHAR(100) NOT NULL,
  level_rank  SMALLINT UNSIGNED NOT NULL,                  -- higher = more senior; unique per campus
  is_active   TINYINT(1) NOT NULL DEFAULT 1,
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NULL,
  updated_by  BIGINT UNSIGNED NULL,
  CONSTRAINT uk_seniority_levels_campus_name UNIQUE (campus_id, name),
  CONSTRAINT uk_seniority_levels_campus_rank UNIQUE (campus_id, level_rank),
  CONSTRAINT fk_seniority_levels_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT chk_seniority_levels_rank CHECK (level_rank >= 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO seniority_levels (campus_id, name, level_rank)
SELECT c.id, v.name, v.level_rank
FROM campuses c
JOIN (
  SELECT 'Staff' AS name, 10 AS level_rank
  UNION ALL SELECT 'Senior staff', 20
  UNION ALL SELECT 'Supervisor', 30
  UNION ALL SELECT 'Assistant Manager', 40
  UNION ALL SELECT 'Manager', 50
  UNION ALL SELECT 'Senior Manager', 60
  UNION ALL SELECT 'Head', 70
) v;

ALTER TABLE designations
  ADD COLUMN seniority_level_id BIGINT UNSIGNED NULL,
  ADD CONSTRAINT fk_designations_seniority_levels FOREIGN KEY (seniority_level_id) REFERENCES seniority_levels (id),
  ADD INDEX idx_designations_seniority_level (seniority_level_id);

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('HR.SENIORITY.ACCESS', 'HR', 'Open the Seniority levels menu'),
  ('HR.SENIORITY.VIEW',   'HR', 'View seniority levels'),
  ('HR.SENIORITY.ADD',    'HR', 'Create seniority levels'),
  ('HR.SENIORITY.EDIT',   'HR', 'Edit and deactivate seniority levels');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('HR.SENIORITY.ACCESS', 'HR.SENIORITY.VIEW', 'HR.SENIORITY.ADD', 'HR.SENIORITY.EDIT')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
