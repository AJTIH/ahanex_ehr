-- 0027_buildings_organization.sql
-- What/why: M2 slice 4 follow-up - connect a building to the organization that owns it (one owner). It is optional
--           (NULL = not yet assigned), so the example buildings already in the database stay as they are and an
--           administrator assigns them. Floors and rooms reach the organization through their building.
-- Tables: buildings (ADD organization_id, FK to organizations)

ALTER TABLE buildings ADD COLUMN organization_id BIGINT UNSIGNED NULL AFTER campus_id;
ALTER TABLE buildings
  ADD CONSTRAINT fk_buildings_organizations FOREIGN KEY (organization_id) REFERENCES organizations (id);
CREATE INDEX idx_buildings_organization ON buildings (organization_id);
