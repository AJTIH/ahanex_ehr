-- 0006_add_master_is_active.sql
-- What/why: master / reference-data rows are now switched on and off with a boolean `is_active`
--           (naming-standard.md "Master / reference-data active flag") instead of a
--           status ENUM('ACTIVE','INACTIVE'). This file adds the new column and copies the current
--           value across; the old `status` column is dropped separately in 0007 so the backfill can
--           be checked before anything is removed (migration-standard.md §2). Approved by the
--           product owner on 2026-10-21. `users.status` is a real lifecycle (ACTIVE/LOCKED/DISABLED)
--           and is not touched.
-- Tables: organizations, campuses, departments, designations, roles (adds is_active)

ALTER TABLE organizations ADD COLUMN is_active TINYINT(1) NOT NULL DEFAULT 1 AFTER name;
UPDATE organizations SET is_active = IF(status = 'ACTIVE', 1, 0);

ALTER TABLE campuses ADD COLUMN is_active TINYINT(1) NOT NULL DEFAULT 1 AFTER timezone;
UPDATE campuses SET is_active = IF(status = 'ACTIVE', 1, 0);

ALTER TABLE departments ADD COLUMN is_active TINYINT(1) NOT NULL DEFAULT 1 AFTER name;
UPDATE departments SET is_active = IF(status = 'ACTIVE', 1, 0);

ALTER TABLE designations ADD COLUMN is_active TINYINT(1) NOT NULL DEFAULT 1 AFTER name;
UPDATE designations SET is_active = IF(status = 'ACTIVE', 1, 0);

ALTER TABLE roles ADD COLUMN is_active TINYINT(1) NOT NULL DEFAULT 1 AFTER is_system;
UPDATE roles SET is_active = IF(status = 'ACTIVE', 1, 0);
