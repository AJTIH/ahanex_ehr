-- 0018_add_assignment_scopes.sql
-- What/why: data scopes. A role assignment used to apply to a whole campus; it now also says WHICH PART of the campus
--           the role's data rights cover:
--             CAMPUS        every organization (the only scope that existed, so every current row stays CAMPUS)
--             ORGANIZATION  one organization (scope_id = organizations.id)
--             DEPARTMENT    one department (scope_id = departments.id)
--             SELF          only records the user owns (scope_id empty)
--           A user may hold the same role at several scopes. scope_id has no foreign key because it points at one of
--           two tables (CLAUDE.md rule 8): the service checks that the organization / department exists, is active and
--           belongs to the campus. scope_key (generated, 0 when scope_id is empty) lets MySQL's unique key see
--           "no scope id" as a value, so the same role cannot be assigned twice at the same scope.
--           Ordinary permission checks still mean "held with CAMPUS scope"; a scoped assignment only works through the
--           scope-aware helpers, so it can never widen an existing check. Requested by the product owner on 2026-10-27.
-- Tables: user_role_assignments (ADD scope_type, scope_id, scope_key; new unique key replaces the old one)

ALTER TABLE user_role_assignments
  ADD COLUMN scope_type ENUM('CAMPUS','ORGANIZATION','DEPARTMENT','SELF') NOT NULL DEFAULT 'CAMPUS' AFTER campus_id,
  ADD COLUMN scope_id   BIGINT UNSIGNED NULL AFTER scope_type,
  ADD COLUMN scope_key  BIGINT UNSIGNED GENERATED ALWAYS AS (COALESCE(scope_id, 0)) STORED AFTER scope_id;

ALTER TABLE user_role_assignments
  ADD CONSTRAINT uk_user_role_scope UNIQUE (user_id, role_id, campus_id, scope_type, scope_key),
  ADD CONSTRAINT chk_user_role_scope CHECK (
    (scope_type IN ('CAMPUS', 'SELF') AND scope_id IS NULL)
    OR (scope_type IN ('ORGANIZATION', 'DEPARTMENT') AND scope_id IS NOT NULL)
  );

-- The old key (user, role, campus) no longer allows the same role at two scopes. The new key starts with user_id,
-- so the foreign key on user_id keeps an index.
ALTER TABLE user_role_assignments DROP INDEX uk_user_role_campus;
