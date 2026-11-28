-- 0029_create_document_masters.sql
-- M5a: the classification masters of the Doc module (doc/plan/phase-1-m5a-document-masters.md, approved 2026-11-19).
-- What/why: before a document can be uploaded it is classified by
--             legal_entities       the trust or company that owns it (its code is the prefix of the category code: QMT-03)
--             document_streams     the area it belongs to (Academic also asks for the institution)
--             document_groups      Renewal / Permanent / Occasional; the group decides whether validity dates are needed
--             document_categories  ONE tree of three levels: master category (1) -> sub category (2) -> nested category (3)
--           The 15 master categories are stored once and shared by every legal entity; the shown code is
--           "<entity code>-<category_no>" and is composed when displayed.
--           parent_key (generated, 0 for a master category) lets the unique key treat "no parent" as a value, the same way
--           user_role_assignments.scope_key does (database-standard 5.9: no nullable column in a unique key).
--           category_no is set on master categories only and is issued from document_sequences (type DOCUMENT_CATEGORY),
--           so it has an index, not a unique key (it is NULL on levels 2 and 3).
--           Rows are deactivated, never deleted. The lists themselves are loaded by `npm run db:seed`
--           (database/seeds/document-masters.js), which is idempotent.
--           Rights: DOC.ENTITY.*, DOC.STREAM.*, DOC.GROUP.*, DOC.CATEGORY.* (Access / View / Add / Edit), campus-wide data.
-- Tables: legal_entities, document_streams, document_groups, document_categories (create);
--         permissions, role_permissions (insert rows)

CREATE TABLE legal_entities (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id   BIGINT UNSIGNED NOT NULL,
  code        VARCHAR(10)  NOT NULL,             -- the prefix, e.g. QMT
  name        VARCHAR(150) NOT NULL,
  is_active   TINYINT(1)   NOT NULL DEFAULT 1,
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NULL,
  updated_by  BIGINT UNSIGNED NULL,
  CONSTRAINT uk_legal_entities_campus_code UNIQUE (campus_id, code),
  CONSTRAINT uk_legal_entities_campus_name UNIQUE (campus_id, name),
  CONSTRAINT fk_legal_entities_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE document_streams (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id   BIGINT UNSIGNED NOT NULL,
  code        VARCHAR(10)  NOT NULL,
  name        VARCHAR(150) NOT NULL,
  is_institution_required TINYINT(1) NOT NULL DEFAULT 0,   -- 1: the upload form asks for the institution (Academic)
  is_active   TINYINT(1)   NOT NULL DEFAULT 1,
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NULL,
  updated_by  BIGINT UNSIGNED NULL,
  CONSTRAINT uk_document_streams_campus_code UNIQUE (campus_id, code),
  CONSTRAINT uk_document_streams_campus_name UNIQUE (campus_id, name),
  CONSTRAINT fk_document_streams_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE document_groups (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id   BIGINT UNSIGNED NOT NULL,
  code        VARCHAR(10)  NOT NULL,
  name        VARCHAR(150) NOT NULL,
  is_validity_required TINYINT(1) NOT NULL DEFAULT 0,      -- 1: a document of this group needs validity dates (Renewal)
  is_active   TINYINT(1)   NOT NULL DEFAULT 1,
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NULL,
  updated_by  BIGINT UNSIGNED NULL,
  CONSTRAINT uk_document_groups_campus_code UNIQUE (campus_id, code),
  CONSTRAINT uk_document_groups_campus_name UNIQUE (campus_id, name),
  CONSTRAINT fk_document_groups_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE document_categories (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id          BIGINT UNSIGNED NOT NULL,
  parent_category_id BIGINT UNSIGNED NULL,                  -- NULL for a master category
  parent_key         BIGINT UNSIGNED GENERATED ALWAYS AS (COALESCE(parent_category_id, 0)) STORED,
  level_no           TINYINT UNSIGNED NOT NULL,             -- 1 master, 2 sub, 3 nested; set by the service from the parent
  category_no        SMALLINT UNSIGNED NULL,                -- master categories only: 1, 2, 3 ... (from document_sequences)
  name               VARCHAR(150) NOT NULL,
  sort_order         INT UNSIGNED NOT NULL DEFAULT 0,       -- order among the children of one parent
  is_active          TINYINT(1)   NOT NULL DEFAULT 1,
  created_at         DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at         DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by         BIGINT UNSIGNED NULL,
  updated_by         BIGINT UNSIGNED NULL,
  CONSTRAINT uk_document_categories_parent_name UNIQUE (campus_id, parent_key, name),
  CONSTRAINT fk_document_categories_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_document_categories_parent FOREIGN KEY (parent_category_id) REFERENCES document_categories (id),
  CONSTRAINT chk_document_categories_level CHECK (level_no BETWEEN 1 AND 3),
  CONSTRAINT chk_document_categories_parent CHECK ((level_no = 1) = (parent_category_id IS NULL)),
  CONSTRAINT chk_document_categories_number CHECK (level_no = 1 OR category_no IS NULL),
  INDEX idx_document_categories_parent (parent_category_id, sort_order),
  INDEX idx_document_categories_number (campus_id, category_no)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('DOC.CATEGORY.ACCESS', 'DOC', 'Open the Document categories menu'),
  ('DOC.CATEGORY.VIEW',   'DOC', 'View document categories'),
  ('DOC.CATEGORY.ADD',    'DOC', 'Create document categories, sub categories and nested categories'),
  ('DOC.CATEGORY.EDIT',   'DOC', 'Rename, reorder and deactivate document categories'),
  ('DOC.ENTITY.ACCESS', 'DOC', 'Open the Trusts and companies menu'),
  ('DOC.ENTITY.VIEW',   'DOC', 'View trusts and companies'),
  ('DOC.ENTITY.ADD',    'DOC', 'Create trusts and companies'),
  ('DOC.ENTITY.EDIT',   'DOC', 'Edit and deactivate trusts and companies'),
  ('DOC.STREAM.ACCESS', 'DOC', 'Open the Document streams menu'),
  ('DOC.STREAM.VIEW',   'DOC', 'View document streams'),
  ('DOC.STREAM.ADD',    'DOC', 'Create document streams'),
  ('DOC.STREAM.EDIT',   'DOC', 'Edit and deactivate document streams'),
  ('DOC.GROUP.ACCESS', 'DOC', 'Open the Document groups menu'),
  ('DOC.GROUP.VIEW',   'DOC', 'View document groups'),
  ('DOC.GROUP.ADD',    'DOC', 'Create document groups'),
  ('DOC.GROUP.EDIT',   'DOC', 'Edit and deactivate document groups');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN (
  'DOC.CATEGORY.ACCESS', 'DOC.CATEGORY.VIEW', 'DOC.CATEGORY.ADD', 'DOC.CATEGORY.EDIT',
  'DOC.ENTITY.ACCESS', 'DOC.ENTITY.VIEW', 'DOC.ENTITY.ADD', 'DOC.ENTITY.EDIT',
  'DOC.STREAM.ACCESS', 'DOC.STREAM.VIEW', 'DOC.STREAM.ADD', 'DOC.STREAM.EDIT',
  'DOC.GROUP.ACCESS', 'DOC.GROUP.VIEW', 'DOC.GROUP.ADD', 'DOC.GROUP.EDIT')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN (
  'DOC.CATEGORY.ACCESS', 'DOC.CATEGORY.VIEW', 'DOC.ENTITY.ACCESS', 'DOC.ENTITY.VIEW',
  'DOC.STREAM.ACCESS', 'DOC.STREAM.VIEW', 'DOC.GROUP.ACCESS', 'DOC.GROUP.VIEW')
WHERE r.code = 'VIEWER';
