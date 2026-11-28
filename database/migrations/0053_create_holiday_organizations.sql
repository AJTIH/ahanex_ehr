-- 0053_create_holiday_organizations.sql
-- Holidays per institution (doc/plan/design-hrm-leave-attendance-masters.md, addendum 2026-11-22).
-- What/why: a holiday applies to every institution (organization) of the campus by default and can instead be limited to chosen ones.
--             holiday_organizations  the institutions a holiday is limited to. NO ROWS = the holiday applies to ALL institutions, so every
--                                    existing holiday keeps its meaning and `holidays` is unchanged. One holiday row can list several institutions.
--                                    Edited as a set (diff replace) from the holiday's Institutions dialog; later attendance and leave modules read it.
-- Tables: holiday_organizations (create)

CREATE TABLE holiday_organizations (
  holiday_id      BIGINT UNSIGNED NOT NULL,
  organization_id BIGINT UNSIGNED NOT NULL,
  created_at      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by      BIGINT UNSIGNED NULL,
  PRIMARY KEY (holiday_id, organization_id),
  CONSTRAINT fk_holiday_organizations_holidays FOREIGN KEY (holiday_id) REFERENCES holidays (id),
  CONSTRAINT fk_holiday_organizations_organizations FOREIGN KEY (organization_id) REFERENCES organizations (id),
  KEY idx_holiday_organizations_organization (organization_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
