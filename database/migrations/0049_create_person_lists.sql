-- 0049_create_person_lists.sql
-- Employee profile, Plan 2 (doc/plan/design-employee-profile.md "Data"; plan: doc/plan/plan-profile-2-lists.md).
-- Needs 0031 (persons), 0042 (education_levels, courses, specializations, boards, universities, registration_councils) and 0048 applied first.
-- What/why: the four repeating-row sections of the profile. Each hangs off the PERSON (so a rehire keeps them), one typed table each.
--             person_relatives        family members who are registered as hospital patients: relation, name, sex, date of birth OR an
--                                     approximate age, contact and the MRD number (required; entered by HR, never looked up live in the
--                                     hospital system). mrd_verified stays 0 until a later slice verifies it. The same MRD number may
--                                     appear on two employees' relatives, but not twice on one person.
--             person_qualifications   level -> course (the course belongs to the level, see courses.education_level_id), optional
--                                     specialization / board / university, year, mark or grade, pass or fail.
--             person_registrations    council registrations of doctors / nurses: number, validity, renewal challan and renewal validity.
--             person_experience       earlier work: institution (own hospital or not), designation, from / to dates, total years
--                                     (derived by the service from the two dates). No previous salary (owner decision).
--           Removing a row sets is_active = 0 (the audit row keeps the old values); nothing is deleted. updated_at is the row's own
--           optimistic-lock token: the service sets it explicitly and refuses a save made on a stale one.
--           No new rights: Plan 1's HR.PROFILE.VIEW / EDIT cover these sections.
-- Tables: person_relatives, person_qualifications, person_registrations, person_experience (create)

CREATE TABLE person_relatives (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  person_id     BIGINT UNSIGNED NOT NULL,
  relation      VARCHAR(40)  NOT NULL,
  name          VARCHAR(150) NOT NULL,
  sex           ENUM('MALE','FEMALE','OTHER') NULL,
  date_of_birth DATE NULL,
  approx_age    TINYINT UNSIGNED NULL,                      -- the age of a relative whose date of birth is unknown
  mobile        VARCHAR(20)  NULL,
  address       VARCHAR(300) NULL,
  mrd_number    VARCHAR(30)  NOT NULL,                      -- hospital MRD number, typed by HR
  mrd_verified  TINYINT(1)   NOT NULL DEFAULT 0,            -- nothing sets this yet
  is_active     TINYINT(1)   NOT NULL DEFAULT 1,
  created_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by    BIGINT UNSIGNED NULL,
  updated_by    BIGINT UNSIGNED NULL,
  CONSTRAINT uk_person_relatives_person_mrd UNIQUE (person_id, mrd_number),
  CONSTRAINT fk_person_relatives_persons FOREIGN KEY (person_id) REFERENCES persons (id),
  CONSTRAINT chk_person_relatives_age CHECK (approx_age IS NULL OR approx_age <= 120),
  INDEX idx_person_relatives_person (person_id, is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE person_qualifications (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  person_id          BIGINT UNSIGNED NOT NULL,
  education_level_id BIGINT UNSIGNED NOT NULL,
  course_id          BIGINT UNSIGNED NOT NULL,
  specialization_id  BIGINT UNSIGNED NULL,
  board_id           BIGINT UNSIGNED NULL,
  university_id      BIGINT UNSIGNED NULL,
  year               SMALLINT UNSIGNED NULL,
  mark_or_grade      VARCHAR(40) NULL,
  pass_fail          ENUM('PASS','FAIL') NULL,
  is_active          TINYINT(1)  NOT NULL DEFAULT 1,
  created_at         DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at         DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by         BIGINT UNSIGNED NULL,
  updated_by         BIGINT UNSIGNED NULL,
  CONSTRAINT fk_person_qualifications_persons FOREIGN KEY (person_id) REFERENCES persons (id),
  CONSTRAINT fk_person_qualifications_levels FOREIGN KEY (education_level_id) REFERENCES education_levels (id),
  CONSTRAINT fk_person_qualifications_courses FOREIGN KEY (course_id) REFERENCES courses (id),
  CONSTRAINT fk_person_qualifications_specializations FOREIGN KEY (specialization_id) REFERENCES specializations (id),
  CONSTRAINT fk_person_qualifications_boards FOREIGN KEY (board_id) REFERENCES boards (id),
  CONSTRAINT fk_person_qualifications_universities FOREIGN KEY (university_id) REFERENCES universities (id),
  INDEX idx_person_qualifications_person (person_id, is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE person_registrations (
  id                      BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  person_id               BIGINT UNSIGNED NOT NULL,
  registration_council_id BIGINT UNSIGNED NOT NULL,
  registration_no         VARCHAR(60) NOT NULL,
  valid_until             DATE NULL,
  renewal_challan_no      VARCHAR(60) NULL,
  renewal_valid_until     DATE NULL,
  is_active               TINYINT(1)  NOT NULL DEFAULT 1,
  created_at              DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at              DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by              BIGINT UNSIGNED NULL,
  updated_by              BIGINT UNSIGNED NULL,
  CONSTRAINT uk_person_registrations_person_council_no UNIQUE (person_id, registration_council_id, registration_no),
  CONSTRAINT fk_person_registrations_persons FOREIGN KEY (person_id) REFERENCES persons (id),
  CONSTRAINT fk_person_registrations_councils FOREIGN KEY (registration_council_id) REFERENCES registration_councils (id),
  INDEX idx_person_registrations_person (person_id, is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE person_experience (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  person_id       BIGINT UNSIGNED NOT NULL,
  institution     VARCHAR(150) NOT NULL,
  is_own_hospital TINYINT(1)   NOT NULL DEFAULT 0,
  designation     VARCHAR(150) NULL,
  from_on         DATE NULL,
  to_on           DATE NULL,                               -- empty = still there ("present")
  total_years     DECIMAL(4,1) NULL,                       -- derived by the service from the two dates, never typed
  is_active       TINYINT(1)   NOT NULL DEFAULT 1,
  created_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by      BIGINT UNSIGNED NULL,
  updated_by      BIGINT UNSIGNED NULL,
  CONSTRAINT fk_person_experience_persons FOREIGN KEY (person_id) REFERENCES persons (id),
  CONSTRAINT chk_person_experience_dates CHECK (to_on IS NULL OR from_on IS NULL OR from_on <= to_on),
  INDEX idx_person_experience_person (person_id, is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
