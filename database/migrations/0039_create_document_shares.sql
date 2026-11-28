-- 0039_create_document_shares.sql
-- What/why: a user with the send right can notify another user about a document by e-mail or WhatsApp. The message
--           carries a link to the document page and its number and title, never the file. The recipient must sign in,
--           unlock Documents and pass every normal check to open it. This table is the record of who sent what to whom
--           (append-only; the recipient is always a user of the system, using the address / number on their own record).
--           Requested by the product owner on 2026-11-19.
-- Tables: document_shares (new)

CREATE TABLE document_shares (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  document_id       BIGINT UNSIGNED NOT NULL,
  sent_by           BIGINT UNSIGNED NOT NULL,
  recipient_user_id BIGINT UNSIGNED NOT NULL,
  channel           ENUM('EMAIL','WHATSAPP') NOT NULL,
  status            ENUM('SENT','FAILED') NOT NULL,
  created_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX idx_document_shares_document (document_id, created_at),
  INDEX idx_document_shares_sender (sent_by, created_at),
  CONSTRAINT fk_document_shares_documents FOREIGN KEY (document_id) REFERENCES documents (id),
  CONSTRAINT fk_document_shares_sender FOREIGN KEY (sent_by) REFERENCES users (id),
  CONSTRAINT fk_document_shares_recipient FOREIGN KEY (recipient_user_id) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
