-- 0042_create_hr_lookup_masters.sql
-- HRM Wave 1 (doc/plan/design-hrm-masters-and-numbering.md, approved 2026-11-21; plan: doc/plan/plan-hrm-wave1-lookup-masters.md).
-- What/why: the plain lookup lists an employee is registered with. They replace the legacy InteliQo (medi_hrm) lists but are NOT
--           copies of them: names are cleaned (spelling, case, duplicates) and only rows the owner approved are loaded.
--           Every table has the same shape: campus_id, (parent), name, is_active, legacy_id, audit columns.
--             * campus-wide lookups: one list for the whole campus; the rights on them are campus-wide only.
--             * name is unique inside its parent (inside the campus for the flat lists). The collation utf8mb4_0900_ai_ci makes the
--               unique key ignore case and accents, so "Edanad" and "EDANAD" cannot both exist. It is a NO PAD collation: spaces and
--               punctuation ("B.A" / "BA", a trailing space) are trimmed and compared by the app (hrMasterRepository.findByName).
--             * parents: states -> nationalities, districts -> states, localities -> districts (+ PIN code), courses -> education levels.
--               A parent is required (NOT NULL), so no nullable column sits in a unique key (database-standard 5.9).
--             * legacy_id keeps the legacy primary key so the import is repeatable (a second run changes nothing) and traceable.
--             * rows are deactivated, never deleted (is_active).
--           Rights: HR.<MASTER>.ACCESS / VIEW / ADD / EDIT for each of the 18 lists, given to SUPER_ADMIN and ADMIN only.
--           Gender stays the existing enum; departments, designations, organizations and campuses already exist and are not repeated here.
-- Tables: salutations, blood_groups, religions, nationalities, states, districts, localities, education_levels, qualifications,
--         courses, specializations, boards, universities, registration_councils, banks, grades, doctor_types, staff_groups (create);
--         permissions, role_permissions (insert rows)

CREATE TABLE salutations (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id   BIGINT UNSIGNED NOT NULL,
  name        VARCHAR(150) NOT NULL,
  is_active   TINYINT(1)   NOT NULL DEFAULT 1,
  legacy_id   BIGINT UNSIGNED NULL,                          -- primary key in the legacy medi_hrm list; NULL for rows added in the app
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NULL,
  updated_by  BIGINT UNSIGNED NULL,
  CONSTRAINT uk_salutations_campus_name UNIQUE (campus_id, name),
  CONSTRAINT uk_salutations_legacy_id UNIQUE (legacy_id),
  CONSTRAINT fk_salutations_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE blood_groups (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id   BIGINT UNSIGNED NOT NULL,
  name        VARCHAR(150) NOT NULL,
  is_active   TINYINT(1)   NOT NULL DEFAULT 1,
  legacy_id   BIGINT UNSIGNED NULL,                          -- primary key in the legacy medi_hrm list; NULL for rows added in the app
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NULL,
  updated_by  BIGINT UNSIGNED NULL,
  CONSTRAINT uk_blood_groups_campus_name UNIQUE (campus_id, name),
  CONSTRAINT uk_blood_groups_legacy_id UNIQUE (legacy_id),
  CONSTRAINT fk_blood_groups_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE religions (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id   BIGINT UNSIGNED NOT NULL,
  name        VARCHAR(150) NOT NULL,
  is_active   TINYINT(1)   NOT NULL DEFAULT 1,
  legacy_id   BIGINT UNSIGNED NULL,                          -- primary key in the legacy medi_hrm list; NULL for rows added in the app
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NULL,
  updated_by  BIGINT UNSIGNED NULL,
  CONSTRAINT uk_religions_campus_name UNIQUE (campus_id, name),
  CONSTRAINT uk_religions_legacy_id UNIQUE (legacy_id),
  CONSTRAINT fk_religions_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE nationalities (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id   BIGINT UNSIGNED NOT NULL,
  name        VARCHAR(150) NOT NULL,
  is_active   TINYINT(1)   NOT NULL DEFAULT 1,
  legacy_id   BIGINT UNSIGNED NULL,                          -- primary key in the legacy medi_hrm list; NULL for rows added in the app
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NULL,
  updated_by  BIGINT UNSIGNED NULL,
  CONSTRAINT uk_nationalities_campus_name UNIQUE (campus_id, name),
  CONSTRAINT uk_nationalities_legacy_id UNIQUE (legacy_id),
  CONSTRAINT fk_nationalities_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE states (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id   BIGINT UNSIGNED NOT NULL,
  nationality_id BIGINT UNSIGNED NOT NULL,
  name        VARCHAR(150) NOT NULL,
  is_active   TINYINT(1)   NOT NULL DEFAULT 1,
  legacy_id   BIGINT UNSIGNED NULL,                          -- primary key in the legacy medi_hrm list; NULL for rows added in the app
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NULL,
  updated_by  BIGINT UNSIGNED NULL,
  CONSTRAINT uk_states_nationality_name UNIQUE (nationality_id, name),
  CONSTRAINT uk_states_legacy_id UNIQUE (legacy_id),
  CONSTRAINT fk_states_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_states_nationalities FOREIGN KEY (nationality_id) REFERENCES nationalities (id),
  INDEX idx_states_campus (campus_id, is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE districts (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id   BIGINT UNSIGNED NOT NULL,
  state_id BIGINT UNSIGNED NOT NULL,
  name        VARCHAR(150) NOT NULL,
  is_active   TINYINT(1)   NOT NULL DEFAULT 1,
  legacy_id   BIGINT UNSIGNED NULL,                          -- primary key in the legacy medi_hrm list; NULL for rows added in the app
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NULL,
  updated_by  BIGINT UNSIGNED NULL,
  CONSTRAINT uk_districts_state_name UNIQUE (state_id, name),
  CONSTRAINT uk_districts_legacy_id UNIQUE (legacy_id),
  CONSTRAINT fk_districts_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_districts_states FOREIGN KEY (state_id) REFERENCES states (id),
  INDEX idx_districts_campus (campus_id, is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE localities (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id   BIGINT UNSIGNED NOT NULL,
  district_id BIGINT UNSIGNED NOT NULL,
  name        VARCHAR(150) NOT NULL,
  pincode     CHAR(6)      NULL,                          -- 6 digits, first digit 1-9; checked by the service
  is_active   TINYINT(1)   NOT NULL DEFAULT 1,
  legacy_id   BIGINT UNSIGNED NULL,                          -- primary key in the legacy medi_hrm list; NULL for rows added in the app
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NULL,
  updated_by  BIGINT UNSIGNED NULL,
  CONSTRAINT uk_localities_district_name UNIQUE (district_id, name),
  CONSTRAINT uk_localities_legacy_id UNIQUE (legacy_id),
  CONSTRAINT fk_localities_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_localities_districts FOREIGN KEY (district_id) REFERENCES districts (id),
  INDEX idx_localities_campus (campus_id, is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE education_levels (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id   BIGINT UNSIGNED NOT NULL,
  name        VARCHAR(150) NOT NULL,
  is_active   TINYINT(1)   NOT NULL DEFAULT 1,
  legacy_id   BIGINT UNSIGNED NULL,                          -- primary key in the legacy medi_hrm list; NULL for rows added in the app
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NULL,
  updated_by  BIGINT UNSIGNED NULL,
  CONSTRAINT uk_education_levels_campus_name UNIQUE (campus_id, name),
  CONSTRAINT uk_education_levels_legacy_id UNIQUE (legacy_id),
  CONSTRAINT fk_education_levels_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE qualifications (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id   BIGINT UNSIGNED NOT NULL,
  name        VARCHAR(150) NOT NULL,
  is_active   TINYINT(1)   NOT NULL DEFAULT 1,
  legacy_id   BIGINT UNSIGNED NULL,                          -- primary key in the legacy medi_hrm list; NULL for rows added in the app
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NULL,
  updated_by  BIGINT UNSIGNED NULL,
  CONSTRAINT uk_qualifications_campus_name UNIQUE (campus_id, name),
  CONSTRAINT uk_qualifications_legacy_id UNIQUE (legacy_id),
  CONSTRAINT fk_qualifications_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE courses (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id   BIGINT UNSIGNED NOT NULL,
  education_level_id BIGINT UNSIGNED NOT NULL,
  name        VARCHAR(150) NOT NULL,
  is_active   TINYINT(1)   NOT NULL DEFAULT 1,
  legacy_id   BIGINT UNSIGNED NULL,                          -- primary key in the legacy medi_hrm list; NULL for rows added in the app
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NULL,
  updated_by  BIGINT UNSIGNED NULL,
  CONSTRAINT uk_courses_education_level_name UNIQUE (education_level_id, name),
  CONSTRAINT uk_courses_legacy_id UNIQUE (legacy_id),
  CONSTRAINT fk_courses_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_courses_education_levels FOREIGN KEY (education_level_id) REFERENCES education_levels (id),
  INDEX idx_courses_campus (campus_id, is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE specializations (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id   BIGINT UNSIGNED NOT NULL,
  name        VARCHAR(150) NOT NULL,
  is_active   TINYINT(1)   NOT NULL DEFAULT 1,
  legacy_id   BIGINT UNSIGNED NULL,                          -- primary key in the legacy medi_hrm list; NULL for rows added in the app
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NULL,
  updated_by  BIGINT UNSIGNED NULL,
  CONSTRAINT uk_specializations_campus_name UNIQUE (campus_id, name),
  CONSTRAINT uk_specializations_legacy_id UNIQUE (legacy_id),
  CONSTRAINT fk_specializations_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE boards (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id   BIGINT UNSIGNED NOT NULL,
  name        VARCHAR(150) NOT NULL,
  is_active   TINYINT(1)   NOT NULL DEFAULT 1,
  legacy_id   BIGINT UNSIGNED NULL,                          -- primary key in the legacy medi_hrm list; NULL for rows added in the app
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NULL,
  updated_by  BIGINT UNSIGNED NULL,
  CONSTRAINT uk_boards_campus_name UNIQUE (campus_id, name),
  CONSTRAINT uk_boards_legacy_id UNIQUE (legacy_id),
  CONSTRAINT fk_boards_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE universities (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id   BIGINT UNSIGNED NOT NULL,
  name        VARCHAR(150) NOT NULL,
  is_active   TINYINT(1)   NOT NULL DEFAULT 1,
  legacy_id   BIGINT UNSIGNED NULL,                          -- primary key in the legacy medi_hrm list; NULL for rows added in the app
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NULL,
  updated_by  BIGINT UNSIGNED NULL,
  CONSTRAINT uk_universities_campus_name UNIQUE (campus_id, name),
  CONSTRAINT uk_universities_legacy_id UNIQUE (legacy_id),
  CONSTRAINT fk_universities_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE registration_councils (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id   BIGINT UNSIGNED NOT NULL,
  name        VARCHAR(150) NOT NULL,
  is_active   TINYINT(1)   NOT NULL DEFAULT 1,
  legacy_id   BIGINT UNSIGNED NULL,                          -- primary key in the legacy medi_hrm list; NULL for rows added in the app
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NULL,
  updated_by  BIGINT UNSIGNED NULL,
  CONSTRAINT uk_registration_councils_campus_name UNIQUE (campus_id, name),
  CONSTRAINT uk_registration_councils_legacy_id UNIQUE (legacy_id),
  CONSTRAINT fk_registration_councils_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE banks (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id   BIGINT UNSIGNED NOT NULL,
  name        VARCHAR(150) NOT NULL,
  is_active   TINYINT(1)   NOT NULL DEFAULT 1,
  legacy_id   BIGINT UNSIGNED NULL,                          -- primary key in the legacy medi_hrm list; NULL for rows added in the app
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NULL,
  updated_by  BIGINT UNSIGNED NULL,
  CONSTRAINT uk_banks_campus_name UNIQUE (campus_id, name),
  CONSTRAINT uk_banks_legacy_id UNIQUE (legacy_id),
  CONSTRAINT fk_banks_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE grades (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id   BIGINT UNSIGNED NOT NULL,
  name        VARCHAR(150) NOT NULL,
  is_active   TINYINT(1)   NOT NULL DEFAULT 1,
  legacy_id   BIGINT UNSIGNED NULL,                          -- primary key in the legacy medi_hrm list; NULL for rows added in the app
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NULL,
  updated_by  BIGINT UNSIGNED NULL,
  CONSTRAINT uk_grades_campus_name UNIQUE (campus_id, name),
  CONSTRAINT uk_grades_legacy_id UNIQUE (legacy_id),
  CONSTRAINT fk_grades_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE doctor_types (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id   BIGINT UNSIGNED NOT NULL,
  name        VARCHAR(150) NOT NULL,
  is_active   TINYINT(1)   NOT NULL DEFAULT 1,
  legacy_id   BIGINT UNSIGNED NULL,                          -- primary key in the legacy medi_hrm list; NULL for rows added in the app
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NULL,
  updated_by  BIGINT UNSIGNED NULL,
  CONSTRAINT uk_doctor_types_campus_name UNIQUE (campus_id, name),
  CONSTRAINT uk_doctor_types_legacy_id UNIQUE (legacy_id),
  CONSTRAINT fk_doctor_types_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE staff_groups (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id   BIGINT UNSIGNED NOT NULL,
  name        VARCHAR(150) NOT NULL,
  is_active   TINYINT(1)   NOT NULL DEFAULT 1,
  legacy_id   BIGINT UNSIGNED NULL,                          -- primary key in the legacy medi_hrm list; NULL for rows added in the app
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NULL,
  updated_by  BIGINT UNSIGNED NULL,
  CONSTRAINT uk_staff_groups_campus_name UNIQUE (campus_id, name),
  CONSTRAINT uk_staff_groups_legacy_id UNIQUE (legacy_id),
  CONSTRAINT fk_staff_groups_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('HR.SALUTATION.ACCESS', 'HR', 'Open the Salutations menu'),
  ('HR.SALUTATION.VIEW',   'HR', 'View salutations'),
  ('HR.SALUTATION.ADD',    'HR', 'Create salutations'),
  ('HR.SALUTATION.EDIT',   'HR', 'Edit and deactivate salutations'),
  ('HR.BLOOD_GROUP.ACCESS', 'HR', 'Open the Blood groups menu'),
  ('HR.BLOOD_GROUP.VIEW',   'HR', 'View blood groups'),
  ('HR.BLOOD_GROUP.ADD',    'HR', 'Create blood groups'),
  ('HR.BLOOD_GROUP.EDIT',   'HR', 'Edit and deactivate blood groups'),
  ('HR.RELIGION.ACCESS', 'HR', 'Open the Religions menu'),
  ('HR.RELIGION.VIEW',   'HR', 'View religions'),
  ('HR.RELIGION.ADD',    'HR', 'Create religions'),
  ('HR.RELIGION.EDIT',   'HR', 'Edit and deactivate religions'),
  ('HR.NATIONALITY.ACCESS', 'HR', 'Open the Nationalities menu'),
  ('HR.NATIONALITY.VIEW',   'HR', 'View nationalities'),
  ('HR.NATIONALITY.ADD',    'HR', 'Create nationalities'),
  ('HR.NATIONALITY.EDIT',   'HR', 'Edit and deactivate nationalities'),
  ('HR.STATE.ACCESS', 'HR', 'Open the States menu'),
  ('HR.STATE.VIEW',   'HR', 'View states'),
  ('HR.STATE.ADD',    'HR', 'Create states'),
  ('HR.STATE.EDIT',   'HR', 'Edit and deactivate states'),
  ('HR.DISTRICT.ACCESS', 'HR', 'Open the Districts menu'),
  ('HR.DISTRICT.VIEW',   'HR', 'View districts'),
  ('HR.DISTRICT.ADD',    'HR', 'Create districts'),
  ('HR.DISTRICT.EDIT',   'HR', 'Edit and deactivate districts'),
  ('HR.LOCALITY.ACCESS', 'HR', 'Open the Localities menu'),
  ('HR.LOCALITY.VIEW',   'HR', 'View localities'),
  ('HR.LOCALITY.ADD',    'HR', 'Create localities'),
  ('HR.LOCALITY.EDIT',   'HR', 'Edit and deactivate localities'),
  ('HR.EDUCATION_LEVEL.ACCESS', 'HR', 'Open the Education levels menu'),
  ('HR.EDUCATION_LEVEL.VIEW',   'HR', 'View education levels'),
  ('HR.EDUCATION_LEVEL.ADD',    'HR', 'Create education levels'),
  ('HR.EDUCATION_LEVEL.EDIT',   'HR', 'Edit and deactivate education levels'),
  ('HR.QUALIFICATION.ACCESS', 'HR', 'Open the Qualifications menu'),
  ('HR.QUALIFICATION.VIEW',   'HR', 'View qualifications'),
  ('HR.QUALIFICATION.ADD',    'HR', 'Create qualifications'),
  ('HR.QUALIFICATION.EDIT',   'HR', 'Edit and deactivate qualifications'),
  ('HR.COURSE.ACCESS', 'HR', 'Open the Courses menu'),
  ('HR.COURSE.VIEW',   'HR', 'View courses'),
  ('HR.COURSE.ADD',    'HR', 'Create courses'),
  ('HR.COURSE.EDIT',   'HR', 'Edit and deactivate courses'),
  ('HR.SPECIALIZATION.ACCESS', 'HR', 'Open the Specializations menu'),
  ('HR.SPECIALIZATION.VIEW',   'HR', 'View specializations'),
  ('HR.SPECIALIZATION.ADD',    'HR', 'Create specializations'),
  ('HR.SPECIALIZATION.EDIT',   'HR', 'Edit and deactivate specializations'),
  ('HR.BOARD.ACCESS', 'HR', 'Open the Boards menu'),
  ('HR.BOARD.VIEW',   'HR', 'View boards'),
  ('HR.BOARD.ADD',    'HR', 'Create boards'),
  ('HR.BOARD.EDIT',   'HR', 'Edit and deactivate boards'),
  ('HR.UNIVERSITY.ACCESS', 'HR', 'Open the Universities menu'),
  ('HR.UNIVERSITY.VIEW',   'HR', 'View universities'),
  ('HR.UNIVERSITY.ADD',    'HR', 'Create universities'),
  ('HR.UNIVERSITY.EDIT',   'HR', 'Edit and deactivate universities'),
  ('HR.REGISTRATION_COUNCIL.ACCESS', 'HR', 'Open the Registration councils menu'),
  ('HR.REGISTRATION_COUNCIL.VIEW',   'HR', 'View registration councils'),
  ('HR.REGISTRATION_COUNCIL.ADD',    'HR', 'Create registration councils'),
  ('HR.REGISTRATION_COUNCIL.EDIT',   'HR', 'Edit and deactivate registration councils'),
  ('HR.BANK.ACCESS', 'HR', 'Open the Banks menu'),
  ('HR.BANK.VIEW',   'HR', 'View banks'),
  ('HR.BANK.ADD',    'HR', 'Create banks'),
  ('HR.BANK.EDIT',   'HR', 'Edit and deactivate banks'),
  ('HR.GRADE.ACCESS', 'HR', 'Open the Grades menu'),
  ('HR.GRADE.VIEW',   'HR', 'View grades'),
  ('HR.GRADE.ADD',    'HR', 'Create grades'),
  ('HR.GRADE.EDIT',   'HR', 'Edit and deactivate grades'),
  ('HR.DOCTOR_TYPE.ACCESS', 'HR', 'Open the Doctor types menu'),
  ('HR.DOCTOR_TYPE.VIEW',   'HR', 'View doctor types'),
  ('HR.DOCTOR_TYPE.ADD',    'HR', 'Create doctor types'),
  ('HR.DOCTOR_TYPE.EDIT',   'HR', 'Edit and deactivate doctor types'),
  ('HR.STAFF_GROUP.ACCESS', 'HR', 'Open the Staff groups menu'),
  ('HR.STAFF_GROUP.VIEW',   'HR', 'View staff groups'),
  ('HR.STAFF_GROUP.ADD',    'HR', 'Create staff groups'),
  ('HR.STAFF_GROUP.EDIT',   'HR', 'Edit and deactivate staff groups');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code REGEXP '^HR[.](SALUTATION|BLOOD_GROUP|RELIGION|NATIONALITY|STATE|DISTRICT|LOCALITY|EDUCATION_LEVEL|QUALIFICATION|COURSE|SPECIALIZATION|BOARD|UNIVERSITY|REGISTRATION_COUNCIL|BANK|GRADE|DOCTOR_TYPE|STAFF_GROUP)[.](ACCESS|VIEW|ADD|EDIT)$'
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
