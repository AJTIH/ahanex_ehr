-- IP module, service entry grid: the services entered together on one screen get one numbered service entry (the Service # of the clinic's screen).
--   ip_service_batches   the numbered header: Service # (series IP_SERVICE), when it was entered, who entered it. request_id is a one-time id the form makes when
--                        it opens: a second save with the same id is refused, so a double click saves one entry. The header is never edited or deleted; whether it
--                        is cancelled is read from its lines.
--   ip_service_entries   gains batch_id: the header a line was saved under. Lines saved before this change keep NULL (they show as "Earlier lines"). The charges
--                        themselves are unchanged, so the part bill and IP billing read the same lines as before.
-- Rights (module IP): IP.SERVICE.PRINT (print a service entry slip). Super admin and Admin get it.
-- Tables: ip_service_batches (create); ip_service_entries (alter); permissions, role_permissions (insert rows)

CREATE TABLE ip_service_batches (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id     BIGINT UNSIGNED NOT NULL,
  admission_id  BIGINT UNSIGNED NOT NULL,
  service_no    VARCHAR(20)  NOT NULL,
  entry_at      DATETIME(3)  NOT NULL,                  -- the entry date and time of the screen (the lines carry their own times)
  request_id    CHAR(36)     NULL,                      -- the one-time id of the form that saved it (double-submit guard)
  created_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by    BIGINT UNSIGNED NOT NULL,
  CONSTRAINT uk_ip_service_batches_no UNIQUE (campus_id, service_no),
  CONSTRAINT uk_ip_service_batches_request UNIQUE (campus_id, request_id),
  CONSTRAINT fk_ip_service_batches_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_ip_service_batches_admissions FOREIGN KEY (admission_id) REFERENCES ip_admissions (id),
  CONSTRAINT fk_ip_service_batches_users FOREIGN KEY (created_by) REFERENCES users (id),
  INDEX idx_ip_service_batches_admission (admission_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

ALTER TABLE ip_service_entries
  ADD COLUMN batch_id BIGINT UNSIGNED NULL AFTER order_id,
  ADD CONSTRAINT fk_ip_service_entries_batches FOREIGN KEY (batch_id) REFERENCES ip_service_batches (id),
  ADD INDEX idx_ip_service_entries_batch (batch_id);

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('IP.SERVICE.PRINT', 'IP', 'Print a service entry slip');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code = 'IP.SERVICE.PRINT'
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
