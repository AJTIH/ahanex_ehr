-- 0007_drop_master_status.sql
-- What/why: second half of the status → is_active change started in 0006. The application reads and
--           writes only `is_active` from this release on, so the old ENUM is removed to leave one
--           source of truth. Approved by the product owner on 2026-10-21 (column drop,
--           migration-standard.md §2). Take a backup before applying this beyond a local database.
-- Tables: organizations, campuses, departments, designations, roles (drops status)

ALTER TABLE organizations DROP COLUMN status;
ALTER TABLE campuses      DROP COLUMN status;
ALTER TABLE departments   DROP COLUMN status;
ALTER TABLE designations  DROP COLUMN status;
ALTER TABLE roles         DROP COLUMN status;
