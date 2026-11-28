-- 0016_campus_holds_organizations.sql
-- What/why: the hierarchy was built as organization -> campus (one organization owning campuses). The business is
--           ONE campus (Travancore Medicity Campus) holding EIGHT organizations (hospital, colleges, clinic...), so it
--           is turned round: campus -> organization -> department.
--           organizations gets campus_id and campuses loses organization_id; the existing organization (id 1, TMC,
--           "Travancore Medicity") keeps its id and becomes Travancore Medicity Hospital (code TMH); the other seven
--           organizations are added by the seed. departments now belong to an organization (organization_id replaces
--           campus_id, since the organization already says which campus); codes are unique within an organization.
--           designations keep organization_id. Role assignments stay on the campus (user_role_assignments.campus_id);
--           organization / department / own-record scopes come with the data-scope work.
--           Approved by the product owner on 2026-10-27 (Q1).
-- Tables: organizations (ADD campus_id), campuses (DROP organization_id), departments (campus_id -> organization_id)

-- 1. organizations -> campus
ALTER TABLE organizations ADD COLUMN campus_id BIGINT UNSIGNED NULL AFTER id;

UPDATE organizations o
  JOIN campuses c ON c.organization_id = o.id
   SET o.campus_id = c.id;
UPDATE organizations
   SET campus_id = (SELECT id FROM campuses ORDER BY id LIMIT 1)
 WHERE campus_id IS NULL;

ALTER TABLE organizations MODIFY campus_id BIGINT UNSIGNED NOT NULL;
ALTER TABLE organizations
  ADD CONSTRAINT fk_organizations_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id);

-- the first organization is the hospital
UPDATE organizations SET code = 'TMH', name = 'Travancore Medicity Hospital' WHERE code = 'TMC';

-- 2. campuses no longer belong to an organization
ALTER TABLE campuses DROP FOREIGN KEY fk_campuses_organizations;
ALTER TABLE campuses DROP COLUMN organization_id;

-- 3. departments belong to an organization
ALTER TABLE departments ADD COLUMN organization_id BIGINT UNSIGNED NULL AFTER id;
UPDATE departments d
   SET d.organization_id = (SELECT MIN(o.id) FROM organizations o WHERE o.campus_id = d.campus_id);
ALTER TABLE departments MODIFY organization_id BIGINT UNSIGNED NOT NULL;
ALTER TABLE departments DROP FOREIGN KEY fk_departments_campuses;
ALTER TABLE departments DROP INDEX uk_departments_campus_code;
ALTER TABLE departments DROP COLUMN campus_id;
ALTER TABLE departments
  ADD CONSTRAINT uk_departments_org_code UNIQUE (organization_id, code),
  ADD CONSTRAINT fk_departments_organizations FOREIGN KEY (organization_id) REFERENCES organizations (id);
