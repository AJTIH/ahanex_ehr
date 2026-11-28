-- 0050_create_person_sensitive.sql
-- Employee profile, Plan 3 (doc/plan/design-employee-profile.md "Data"; plan: doc/plan/plan-profile-3-sensitive.md).
-- Needs 0031 (persons), 0042 (banks) and 0048 (person_profile_sections) applied first.
-- What/why: the restricted data of a person: statutory identifiers and bank details. They hang off the PERSON.
--             Every sensitive value is ENCRYPTED BY THE APPLICATION (a "v1:iv:tag:cipher" string, up to about 255 characters) before it
--             reaches these tables; this database never holds a PAN, Aadhaar, passport, licence, PF/UAN/ESI/NPS/LWF or account number in
--             plain text. Reading them needs HR.SENSITIVE.VIEW and is audited.
--             person_statutory   one row per person. *_enc = the encrypted value; *_last4 = the last four characters in clear, for display
--                                and search only (VARCHAR(4), not CHAR(4): CHAR would pad / trim a value shorter than four characters, so
--                                the column stores exactly what exists). pan_hash / aadhaar_hash = a 64-character HMAC-SHA256 hex of the
--                                normalised value, used only to detect the same number on two people (UNIQUE; NULLs never collide).
--                                pf / esi / nps / lwf have a status flag (0 = not applicable) next to their number.
--             person_bank        one row per person: bank (from the banks master), branch, encrypted account number with its last four,
--                                IFSC and salary type.
--             person_profile_sections.section gains STATUTORY and BANK, so the two new sections get their own optimistic-lock token
--                                (the four existing values and their order are kept).
--           No new rights: HR.SENSITIVE.VIEW and HR.PROFILE.VIEW / EDIT already exist.
-- Tables: person_statutory, person_bank (create); person_profile_sections (alter: section ENUM)

CREATE TABLE person_statutory (
  person_id        BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  pan_enc          VARCHAR(255) NULL,
  pan_last4        VARCHAR(4)   NULL,
  pan_hash         CHAR(64)     NULL,                         -- HMAC-SHA256 hex, duplicate detection only
  aadhaar_enc      VARCHAR(255) NULL,
  aadhaar_last4    VARCHAR(4)   NULL,
  aadhaar_hash     CHAR(64)     NULL,                         -- HMAC-SHA256 hex, duplicate detection only
  passport_enc     VARCHAR(255) NULL,
  passport_last4   VARCHAR(4)   NULL,
  licence_enc      VARCHAR(255) NULL,
  licence_last4    VARCHAR(4)   NULL,
  pf_status        TINYINT(1)   NOT NULL DEFAULT 0,
  pf_no_enc        VARCHAR(255) NULL,
  pf_no_last4      VARCHAR(4)   NULL,
  uan_enc          VARCHAR(255) NULL,
  uan_last4        VARCHAR(4)   NULL,
  esi_status       TINYINT(1)   NOT NULL DEFAULT 0,
  esi_no_enc       VARCHAR(255) NULL,
  esi_no_last4     VARCHAR(4)   NULL,
  nps_status       TINYINT(1)   NOT NULL DEFAULT 0,
  nps_no_enc       VARCHAR(255) NULL,
  nps_no_last4     VARCHAR(4)   NULL,
  lwf_status       TINYINT(1)   NOT NULL DEFAULT 0,
  lwf_no_enc       VARCHAR(255) NULL,
  lwf_no_last4     VARCHAR(4)   NULL,
  created_at       DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at       DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by       BIGINT UNSIGNED NULL,
  updated_by       BIGINT UNSIGNED NULL,
  CONSTRAINT uk_person_statutory_pan_hash UNIQUE (pan_hash),
  CONSTRAINT uk_person_statutory_aadhaar_hash UNIQUE (aadhaar_hash),
  CONSTRAINT fk_person_statutory_persons FOREIGN KEY (person_id) REFERENCES persons (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE person_bank (
  person_id        BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  bank_id          BIGINT UNSIGNED NULL,
  branch           VARCHAR(150) NULL,
  account_no_enc   VARCHAR(255) NULL,
  account_no_last4 VARCHAR(4)   NULL,
  ifsc             VARCHAR(11)  NULL,
  salary_type      VARCHAR(30)  NULL,
  created_at       DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at       DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by       BIGINT UNSIGNED NULL,
  updated_by       BIGINT UNSIGNED NULL,
  CONSTRAINT fk_person_bank_persons FOREIGN KEY (person_id) REFERENCES persons (id),
  CONSTRAINT fk_person_bank_banks FOREIGN KEY (bank_id) REFERENCES banks (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

ALTER TABLE person_profile_sections
  MODIFY section ENUM('PERSONAL','CONTACT','LANGUAGES','VERIFICATION','STATUTORY','BANK') NOT NULL;
