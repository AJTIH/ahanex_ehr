-- IP admission request from the consultation: the doctor advises that the patient be admitted and says why, to which department, what kind of bed,
-- how long the stay is expected to be and how it is paid. One request per consultation; it is saved with the consultation draft and locked when the
-- consultation is completed. The IP admission module (not built yet) picks the REQUESTED ones up, registers the admission and sets the status.
--   status: REQUESTED (waiting for the IP desk), ADMITTED, DECLINED, CANCELLED - only REQUESTED is set from the consultation
-- Rights: OPD.ADMISSION.VIEW / ADD / EDIT. Super admin, Admin and Doctor get them.
-- Tables: consultation_admission_requests (create); permissions, role_permissions (insert rows)

CREATE TABLE IF NOT EXISTS consultation_admission_requests (
  id                     BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id              BIGINT UNSIGNED NOT NULL,
  consultation_id        BIGINT UNSIGNED NOT NULL,
  patient_id             BIGINT UNSIGNED NOT NULL,
  doctor_id              BIGINT UNSIGNED NOT NULL,         -- the doctor who advised the admission (the consultation's doctor)
  admission_type         VARCHAR(20)  NOT NULL,            -- ELECTIVE, EMERGENCY, DAY_CARE, MATERNITY (the list is in the app)
  priority               VARCHAR(10)  NOT NULL DEFAULT 'ROUTINE',  -- ROUTINE or URGENT
  department_id          BIGINT UNSIGNED NULL,             -- the admitting department
  bed_category           VARCHAR(20)  NOT NULL,            -- GENERAL, SEMI_PRIVATE, PRIVATE, DELUXE, ICU, ... (the list is in the app)
  provisional_diagnosis  VARCHAR(250) NULL,
  reason                 VARCHAR(500) NULL,
  expected_stay_days     SMALLINT UNSIGNED NULL,
  insurance_type         VARCHAR(20)  NOT NULL DEFAULT 'CASH',   -- CASH, INSURANCE, CORPORATE, GOVERNMENT
  remarks                VARCHAR(500) NULL,
  status                 VARCHAR(12)  NOT NULL DEFAULT 'REQUESTED',
  created_at             DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at             DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by             BIGINT UNSIGNED NOT NULL,
  CONSTRAINT uk_admission_requests_consultation UNIQUE (consultation_id),
  CONSTRAINT fk_admission_requests_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_admission_requests_consultations FOREIGN KEY (consultation_id) REFERENCES consultations (id),
  CONSTRAINT fk_admission_requests_patients FOREIGN KEY (patient_id) REFERENCES patients (id),
  CONSTRAINT fk_admission_requests_doctors FOREIGN KEY (doctor_id) REFERENCES doctors (id),
  CONSTRAINT fk_admission_requests_departments FOREIGN KEY (department_id) REFERENCES departments (id),
  CONSTRAINT fk_admission_requests_users FOREIGN KEY (created_by) REFERENCES users (id),
  INDEX idx_admission_requests_status (campus_id, status, created_at),
  INDEX idx_admission_requests_patient (patient_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('OPD.ADMISSION.VIEW', 'OPD', 'See the IP admission request of a consultation'),
  ('OPD.ADMISSION.ADD',  'OPD', 'Request the admission of the patient of one''s own consultation'),
  ('OPD.ADMISSION.EDIT', 'OPD', 'Change or withdraw an admission request already saved (while the consultation is open)');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('OPD.ADMISSION.VIEW', 'OPD.ADMISSION.ADD', 'OPD.ADMISSION.EDIT')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN', 'DOCTOR');
