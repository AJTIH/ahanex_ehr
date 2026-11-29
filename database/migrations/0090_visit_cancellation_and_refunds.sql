-- 0090_visit_cancellation_and_refunds.sql
-- Clinic, consultation booking (doc/plan/design-clinic-consultation-registration.md; owner request 2026-11-29: a cancelled appointment or
-- consultation must be freed in the registration and revisit sections).
-- What/why: 1. A cancelled visit gives its token or time slot back. The two unique keys on op_visits (migration 0089) held a cancelled visit's
--              token and slot for ever, so they are replaced by keys on generated columns that are NULL for a cancelled visit (a NULL is not a
--              value in a unique key): the token / slot is unique among visits that are still live, and free again once one is cancelled.
--              Who cancelled it, when and why is kept on the visit (cancelled_at / cancelled_by / cancel_reason); the row itself stays.
--           2. visit_refunds: when a visit that has been paid for is cancelled, the money goes back and the refund is recorded (amount, mode,
--              reference, reason, who). Append-only like payments; the refund number comes from the REFUND series (numbering_prefixes).
--           Only the consultation receipt is refunded (owner, 2026-11-29): the registration fee is kept, because a cancelled visit does not undo the
--           patient's registration or give the patient number back; the service works out the refund amount.
--           Rights: VISIT.CANCEL.ADD (cancel a visit) and VISIT.REFUND.ADD (give money back; "with authorization"): administrators get both,
--           reception can cancel (an unpaid visit) but not refund.
-- Tables: op_visits (add cancel columns and generated keys, replace two unique keys); visit_refunds (create);
--         permissions, role_permissions (insert rows)

ALTER TABLE op_visits
  ADD COLUMN cancelled_at   DATETIME(3) NULL AFTER status,
  ADD COLUMN cancelled_by   BIGINT UNSIGNED NULL AFTER cancelled_at,
  ADD COLUMN cancel_reason  VARCHAR(250) NULL AFTER cancelled_by,
  ADD COLUMN live_token_no  SMALLINT UNSIGNED GENERATED ALWAYS AS (IF(status = 'CANCELLED', NULL, token_no)) STORED,
  ADD COLUMN live_slot_start TIME GENERATED ALWAYS AS (IF(status = 'CANCELLED', NULL, slot_start)) STORED,
  DROP INDEX uk_op_visits_token,
  DROP INDEX uk_op_visits_slot,
  ADD CONSTRAINT uk_op_visits_live_token UNIQUE (doctor_id, visit_date, session_id, live_token_no),
  ADD CONSTRAINT uk_op_visits_live_slot UNIQUE (doctor_id, visit_date, live_slot_start),
  ADD CONSTRAINT fk_op_visits_cancelled_by FOREIGN KEY (cancelled_by) REFERENCES users (id);

CREATE TABLE visit_refunds (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id    BIGINT UNSIGNED NOT NULL,
  visit_id     BIGINT UNSIGNED NOT NULL,
  refund_no    VARCHAR(20)  NOT NULL,
  amount       DECIMAL(10,2) NOT NULL,
  mode         ENUM('CASH','UPI','CARD') NOT NULL,
  reference    VARCHAR(40)  NULL,
  reason       VARCHAR(250) NOT NULL,
  refunded_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  refunded_by  BIGINT UNSIGNED NOT NULL,
  CONSTRAINT uk_visit_refunds_no UNIQUE (campus_id, refund_no),
  CONSTRAINT fk_visit_refunds_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_visit_refunds_visits FOREIGN KEY (visit_id) REFERENCES op_visits (id),
  CONSTRAINT fk_visit_refunds_refunded_by FOREIGN KEY (refunded_by) REFERENCES users (id),
  CONSTRAINT chk_visit_refunds_amount CHECK (amount > 0),
  INDEX idx_visit_refunds_visit (visit_id),
  INDEX idx_visit_refunds_day (campus_id, refunded_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('VISIT.CANCEL.ADD', 'VISIT', 'Cancel a visit (its token or time slot is freed)'),
  ('VISIT.REFUND.ADD', 'VISIT', 'Give money back for a cancelled visit that was paid');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('VISIT.CANCEL.ADD', 'VISIT.REFUND.ADD')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code = 'VISIT.CANCEL.ADD'
WHERE r.code = 'RECEPTIONIST';
