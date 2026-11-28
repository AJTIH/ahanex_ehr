-- 0004_create_audit_events.sql
-- What/why: append-only audit trail (CLAUDE.md rule 11). Rows are never updated or deleted and
--           never contain passwords, hashes or tokens.
-- Tables: audit_events

CREATE TABLE audit_events (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  event_time    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  actor_user_id BIGINT UNSIGNED NULL,                  -- NULL for system / failed-login events
  campus_id      BIGINT UNSIGNED NULL,
  event_type    VARCHAR(40) NOT NULL,
  entity_type   VARCHAR(50) NOT NULL,
  entity_id     BIGINT UNSIGNED NULL,                  -- no FK: entity may be any table
  summary       VARCHAR(255) NOT NULL,
  old_values    JSON NULL,
  new_values    JSON NULL,
  ip_address    VARCHAR(45) NULL,
  INDEX idx_audit_events_entity (entity_type, entity_id, event_time),
  INDEX idx_audit_events_actor (actor_user_id, event_time),
  INDEX idx_audit_events_type_time (event_type, event_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
