-- 0058_approval_analytics_and_comments.sql
-- Approval engine v2, slice AW5: analytics rights, the comment thread of a request, and the indexes the analytics queries need
-- (doc/plan/design-approval-engine-v2.md §2 "Migration 0057_approval_analytics_rights" - the design's number; the real number is 0058
-- because 0055-0057 were taken by AW2b-AW4 - §9 Analytics; doc/plan/approval-reference-gap.md R6 / #9 and #11).
-- BEFORE APPLYING: 0054, 0055, 0056 and 0057 are applied; take a database BACKUP; run the read-only database/ops/preflight-0058.sql
--           (every count as stated there). Afterwards run database/ops/verify-0058.sql. The new build reads approval_comments on every
--           request page and the analytics page needs the indexes and rights: deploy it only AFTER this migration. The old build never
--           names the new table, rights or indexes, so this migration may run before the deploy. Runbook:
--           doc/plan/runbook-approval-engine-v2-0054.md, section "0058". Not re-runnable after a partial failure (CREATE TABLE /
--           ADD INDEX); the INSERT IGNORE rights are safe to repeat. Existing rows are not changed.
-- What/why:
--   approval_comments    A free comment thread per request, separate from the decisions (a comment never changes a status). Append-only:
--                        the application has no update or delete for it (rule 7); a comment is posted only while the request waits
--                        (PENDING), by someone who may open the request, at most 20 per person and request (service rules). The body is
--                        never copied into audit_events or a notification.
--   indexes              The analytics page aggregates over a date range of at most a year (rule 16). EXPLAIN of its queries
--                        (.superpowers/aw5-report.md "EXPLAIN notes") showed three ranges no existing index serves:
--                        - approval_requests (campus_id, completed_at): requests finished in the range (KPIs, average / median time,
--                          time per step, monthly rejected / returned). Before: ref on campus_id + a scan of every campus request.
--                        - approval_requests (campus_id, submitted_at): requests sent in the range per month. The existing
--                          (campus_id, status, submitted_at) needs a status; this one also serves All requests without a status filter.
--                        - approval_actions (created_at, action): decisions taken in the range (decisions by approver, delegates
--                          "acting for"). Before: a full scan of the append-only action log.
--                        Pending figures use the existing (campus_id, status, id) and the assignment indexes (no change).
--   rights               WORKFLOW.ANALYTICS.ACCESS (open Approvals -> Oversight -> Analytics, campus-wide) and WORKFLOW.ANALYTICS.VIEW
--                        (the figures and approver names, scope-aware like WORKFLOW.REQUEST.VIEW: campus, organization or department
--                        of the request) to SUPER_ADMIN and ADMIN for the whole campus. A head of department can be given VIEW with
--                        DEPARTMENT scope (and ACCESS campus-wide) through a role assignment.
-- Tables: approval_comments (create); approval_requests, approval_actions (add indexes); permissions, role_permissions (insert rows)

-- 1. The comment thread (append-only).
CREATE TABLE approval_comments (
  id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  approval_request_id  BIGINT UNSIGNED NOT NULL,
  user_id              BIGINT UNSIGNED NOT NULL,                       -- the author
  body                 VARCHAR(1000) NOT NULL,
  created_at           DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_approval_comments_requests FOREIGN KEY (approval_request_id) REFERENCES approval_requests (id),
  CONSTRAINT fk_approval_comments_users FOREIGN KEY (user_id) REFERENCES users (id),
  CONSTRAINT chk_approval_comments_body CHECK (CHAR_LENGTH(TRIM(body)) >= 1),
  INDEX idx_approval_comments_request (approval_request_id, id),          -- the thread, oldest first
  INDEX idx_approval_comments_user_request (user_id, approval_request_id) -- the 20-per-person limit
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 2. Indexes for the analytics ranges (in-place, no table copy; existing rows unchanged).
ALTER TABLE approval_requests
  ADD INDEX idx_approval_requests_campus_completed (campus_id, completed_at),
  ADD INDEX idx_approval_requests_campus_submitted (campus_id, submitted_at);

ALTER TABLE approval_actions
  ADD INDEX idx_approval_actions_created (created_at, action);

-- 3. Rights: Approvals -> Oversight -> Analytics.
INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('WORKFLOW.ANALYTICS.ACCESS', 'APPROVALS', 'Open Approvals -> Oversight -> Analytics'),
  ('WORKFLOW.ANALYTICS.VIEW', 'APPROVALS', 'View approval analytics in your scope (campus, organization or department), with approver names');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('WORKFLOW.ANALYTICS.ACCESS', 'WORKFLOW.ANALYTICS.VIEW')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
