-- 0048_create_person_profiles.sql
-- Employee profile, Plan 1 (doc/plan/design-employee-profile.md "Data"; plan: doc/plan/plan-profile-1-foundation.md).
-- Needs 0031 (persons) and 0042 (blood_groups, religions, nationalities, states, districts, localities) applied first.
-- What/why: the personal details of a person. They hang off the PERSON (not the employee term), so a rehire or a renewal keeps them.
--             person_profiles          one row per person: date of birth, gender, marital status, spouse/guardian, blood group,
--                                      religion, nationality, phone, notice period, remarks. Every field is optional (a profile is
--                                      filled in over time); the master references are NULL-able FKs to the Wave 1 lists.
--             person_addresses         at most one PERMANENT and one PRESENT address per person (UNIQUE person_id + kind).
--             person_languages         one row per language the person knows, with read / write / speak flags. The language is a fixed
--                                      list (CHECK); OTHER carries a free-text name in other_name.
--             person_verifications     one row per person: whether verification is required and its status, and the optional
--                                      second-level verification. The status is NULL until a verification is recorded.
--             person_profile_sections  the optimistic-lock token of each editable section (PERSONAL, CONTACT, LANGUAGES, VERIFICATION):
--                                      the service sets updated_at explicitly (no ON UPDATE) and refuses a save made on a stale token.
--           Rights: HR.PROFILE.ACCESS / VIEW / EDIT, given to SUPER_ADMIN and ADMIN only.
-- Tables: person_profiles, person_addresses, person_languages, person_verifications, person_profile_sections (create);
--         permissions, role_permissions (insert rows)

CREATE TABLE person_profiles (
  person_id          BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  date_of_birth      DATE NULL,
  gender             ENUM('MALE','FEMALE','OTHER') NULL,
  marital_status     ENUM('SINGLE','MARRIED','WIDOWED','DIVORCED','SEPARATED') NULL,
  spouse_or_guardian VARCHAR(150) NULL,
  blood_group_id     BIGINT UNSIGNED NULL,
  religion_id        BIGINT UNSIGNED NULL,
  nationality_id     BIGINT UNSIGNED NULL,
  phone              VARCHAR(20) NULL,
  notice_period_days SMALLINT UNSIGNED NULL,
  remarks            VARCHAR(500) NULL,
  created_at         DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at         DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by         BIGINT UNSIGNED NULL,
  updated_by         BIGINT UNSIGNED NULL,
  CONSTRAINT fk_person_profiles_persons FOREIGN KEY (person_id) REFERENCES persons (id),
  CONSTRAINT fk_person_profiles_blood_groups FOREIGN KEY (blood_group_id) REFERENCES blood_groups (id),
  CONSTRAINT fk_person_profiles_religions FOREIGN KEY (religion_id) REFERENCES religions (id),
  CONSTRAINT fk_person_profiles_nationalities FOREIGN KEY (nationality_id) REFERENCES nationalities (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE person_addresses (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  person_id   BIGINT UNSIGNED NOT NULL,
  kind        ENUM('PERMANENT','PRESENT') NOT NULL,
  line1       VARCHAR(150) NOT NULL,
  line2       VARCHAR(150) NULL,
  pincode     VARCHAR(10) NULL,
  state_id    BIGINT UNSIGNED NULL,
  district_id BIGINT UNSIGNED NULL,
  locality_id BIGINT UNSIGNED NULL,
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NULL,
  updated_by  BIGINT UNSIGNED NULL,
  CONSTRAINT uk_person_addresses_person_kind UNIQUE (person_id, kind),
  CONSTRAINT fk_person_addresses_persons FOREIGN KEY (person_id) REFERENCES persons (id),
  CONSTRAINT fk_person_addresses_states FOREIGN KEY (state_id) REFERENCES states (id),
  CONSTRAINT fk_person_addresses_districts FOREIGN KEY (district_id) REFERENCES districts (id),
  CONSTRAINT fk_person_addresses_localities FOREIGN KEY (locality_id) REFERENCES localities (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE person_languages (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  person_id     BIGINT UNSIGNED NOT NULL,
  language_code VARCHAR(20) NOT NULL,
  other_name    VARCHAR(60) NULL,                          -- the language name when language_code is OTHER
  can_read      TINYINT(1) NOT NULL DEFAULT 0,
  can_write     TINYINT(1) NOT NULL DEFAULT 0,
  can_speak     TINYINT(1) NOT NULL DEFAULT 0,
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by    BIGINT UNSIGNED NULL,
  updated_by    BIGINT UNSIGNED NULL,
  CONSTRAINT uk_person_languages_person_code UNIQUE (person_id, language_code),
  CONSTRAINT fk_person_languages_persons FOREIGN KEY (person_id) REFERENCES persons (id),
  CONSTRAINT chk_person_languages_code CHECK (language_code IN ('MALAYALAM','HINDI','ENGLISH','TAMIL','ARABIC','OTHER'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE person_verifications (
  person_id             BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  required              TINYINT(1) NOT NULL DEFAULT 0,
  status                ENUM('PENDING','VERIFIED','FAILED') NULL,
  remarks               VARCHAR(500) NULL,
  second_level_required TINYINT(1) NOT NULL DEFAULT 0,
  second_level_status   ENUM('PENDING','VERIFIED','FAILED') NULL,
  second_level_remarks  VARCHAR(500) NULL,
  created_at            DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at            DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by            BIGINT UNSIGNED NULL,
  updated_by            BIGINT UNSIGNED NULL,
  CONSTRAINT fk_person_verifications_persons FOREIGN KEY (person_id) REFERENCES persons (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE person_profile_sections (
  person_id  BIGINT UNSIGNED NOT NULL,
  section    ENUM('PERSONAL','CONTACT','LANGUAGES','VERIFICATION') NOT NULL,
  updated_at DATETIME(3) NOT NULL,                         -- set explicitly by the service on every save (the lock token)
  updated_by BIGINT UNSIGNED NULL,
  PRIMARY KEY (person_id, section),
  CONSTRAINT fk_person_profile_sections_persons FOREIGN KEY (person_id) REFERENCES persons (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('HR.PROFILE.ACCESS', 'HR', 'Open the Employee profile page'),
  ('HR.PROFILE.VIEW',   'HR', 'View an employee''s profile (personal, contact, languages, verification)'),
  ('HR.PROFILE.EDIT',   'HR', 'Edit an employee''s profile sections');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('HR.PROFILE.ACCESS', 'HR.PROFILE.VIEW', 'HR.PROFILE.EDIT')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
