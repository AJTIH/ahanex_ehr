-- 0036_create_document_user_rights.sql
-- What/why: what each user may DO with document files, on top of the role rights: view, print, download, send by
--           e-mail, send by WhatsApp. Every right is OFF unless an administrator switches it on (Doc -> Document
--           rights). No row = nothing allowed. Only Super Administrator / Administrator can switch the WhatsApp right
--           (enforced by the service, audited). Super Administrator and Administrator roles hold the other rights
--           implicitly (service rule), so they cannot lock themselves out.
--           ROLLOUT SAFETY: so nobody loses access on the day this ships, every user who ALREADY holds the
--           document-view right through an active role gets can_view = 1. Nobody gets print, download or send.
--           Requested by the product owner on 2026-11-19.
-- Tables: document_user_rights (new)

CREATE TABLE document_user_rights (
  user_id           BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  can_view          TINYINT(1) NOT NULL DEFAULT 0,
  can_print         TINYINT(1) NOT NULL DEFAULT 0,
  can_download      TINYINT(1) NOT NULL DEFAULT 0,
  can_send_email    TINYINT(1) NOT NULL DEFAULT 0,
  can_send_whatsapp TINYINT(1) NOT NULL DEFAULT 0,
  updated_by        BIGINT UNSIGNED NULL,
  created_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_document_user_rights_users FOREIGN KEY (user_id) REFERENCES users (id),
  CONSTRAINT fk_document_user_rights_updated_by FOREIGN KEY (updated_by) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO document_user_rights (user_id, can_view)
SELECT DISTINCT a.user_id, 1
FROM user_role_assignments a
JOIN roles r ON r.id = a.role_id AND r.is_active = 1
JOIN role_permissions rp ON rp.role_id = r.id
JOIN permissions pm ON pm.id = rp.permission_id AND pm.code = 'DOC.DOCUMENT.VIEW';
