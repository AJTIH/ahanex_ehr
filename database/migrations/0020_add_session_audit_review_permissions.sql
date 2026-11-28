-- 0020_add_session_audit_review_permissions.sql
-- What/why: three read-only administration screens under Settings & Master, each with the usual Access (open the menu)
--           and View (read its data) rights:
--             Active sessions  - everyone's live sessions, with the right to end one      SESSION.ACCESS, SESSION.VIEW (SESSION.REVOKE exists)
--             Audit trail      - search the append-only audit_events                      AUDIT.ACCESS (AUDIT.VIEW exists)
--             Access review    - who holds which role, where, with their sign-in options  REVIEW.ACCESS, REVIEW.VIEW
--           They are given to the roles that already hold the matching right (SESSION.REVOKE -> the two session rights,
--           AUDIT.VIEW -> AUDIT.ACCESS) and the access review to the Super Administrator and Administrator. The Viewer
--           and custom roles do not get them. Requested by the product owner on 2026-10-27.
--           The audit screen searches by date range (at most 90 days), which the existing indexes (type / actor / record
--           first) cannot serve, so audit_events gets an index on event_time. The table stays append-only.
-- Tables: permissions (insert rows), role_permissions (insert rows), audit_events (ADD INDEX)

ALTER TABLE audit_events ADD INDEX idx_audit_events_time (event_time);

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('SESSION.ACCESS', 'AUTH',   'Open the Active sessions menu'),
  ('SESSION.VIEW',   'AUTH',   'View everyone''s active sessions'),
  ('AUDIT.ACCESS',   'AUDIT',  'Open the Audit trail menu'),
  ('REVIEW.ACCESS',  'REVIEW', 'Open the Access review menu'),
  ('REVIEW.VIEW',    'REVIEW', 'View who holds which role, where');

-- whoever may end a session may open and read the sessions list
INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT DISTINCT rp.role_id, n.id
FROM role_permissions rp
JOIN permissions p ON p.id = rp.permission_id AND p.code = 'SESSION.REVOKE'
JOIN permissions n ON n.code IN ('SESSION.ACCESS', 'SESSION.VIEW');

-- whoever may read the audit trail may open its menu
INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT DISTINCT rp.role_id, n.id
FROM role_permissions rp
JOIN permissions p ON p.id = rp.permission_id AND p.code = 'AUDIT.VIEW'
JOIN permissions n ON n.code = 'AUDIT.ACCESS';

-- the access review starts with the administrator roles only
INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('REVIEW.ACCESS', 'REVIEW.VIEW')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
