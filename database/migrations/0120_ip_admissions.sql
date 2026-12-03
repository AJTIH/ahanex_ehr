-- IP module, first part: IP Admission. An admission creates the inpatient encounter of a registered patient. Each admission has its own IP number
-- (IP_ADMISSION series) and is the anchor for the clinical record, the bed, the services and the billing account that later IP parts hang on.
-- A patient can be admitted many times (many IP numbers) but cannot have two admissions standing at once.
--   ip_admissions            the admission: patient, when, type and source, department, admitting and consultant doctor, referring doctor, diagnosis,
--                            reason, attender, how it is paid, expected discharge. request_id links the doctor's admission request from the
--                            consultation (one request makes one admission). Cancelling sets status CANCELLED with who, when and why; nothing is deleted.
--   ip_admission_documents   the document checklist of an admission (consent, patient ID, insurance, initial assessment, doctor admission notes,
--                            declaration): received or not, when and by whom. Files are not stored here (the file engine is not wired in yet).
--   consultation_admission_requests   status moves REQUESTED -> ADMITTED / DECLINED, with who handled it, when, and a decline reason.
-- Rights (module IP): IP.ACCESS, IP.REQUEST.ACCESS/VIEW/EDIT (decline), IP.ADMISSION.ACCESS/VIEW/ADD/EDIT/PRINT, IP.ADMISSION.CANCEL.ADD.
-- Super admin and Admin get all of them.
-- Tables: ip_admissions, ip_admission_documents (create); consultation_admission_requests (alter); permissions, role_permissions (insert rows)

CREATE TABLE ip_admissions (
  id                        BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id                 BIGINT UNSIGNED NOT NULL,
  ip_no                     VARCHAR(20)  NOT NULL,
  patient_id                BIGINT UNSIGNED NOT NULL,
  request_id                BIGINT UNSIGNED NULL,               -- the consultation admission request this admission fulfils
  visit_id                  BIGINT UNSIGNED NULL,               -- the OP visit it came from
  admitted_at               DATETIME(3)  NOT NULL,
  admission_type            VARCHAR(20)  NOT NULL,              -- EMERGENCY, ELECTIVE, DIRECT, TRANSFER, DAY_CARE, MATERNITY (the list is in the app)
  admission_source          VARCHAR(20)  NOT NULL,              -- OP, EMERGENCY, DIRECT, TRANSFER
  department_id             BIGINT UNSIGNED NOT NULL,
  admitting_doctor_id       BIGINT UNSIGNED NOT NULL,
  consultant_doctor_id      BIGINT UNSIGNED NOT NULL,
  referring_doctor_name     VARCHAR(150) NULL,                  -- a referring doctor may be from outside the clinic
  provisional_diagnosis     VARCHAR(250) NOT NULL,
  admission_reason          VARCHAR(500) NOT NULL,
  attender_name             VARCHAR(120) NOT NULL,
  attender_relationship_id  BIGINT UNSIGNED NULL,
  attender_mobile           VARCHAR(15)  NOT NULL,
  attender_address          VARCHAR(250) NULL,
  insurance_type            VARCHAR(20)  NOT NULL,              -- CASH, INSURANCE, CORPORATE, GOVERNMENT
  expected_discharge_date   DATE         NULL,
  status                    VARCHAR(12)  NOT NULL DEFAULT 'ADMITTED',   -- ADMITTED, CANCELLED (DISCHARGED comes with the discharge part)
  cancelled_at              DATETIME(3)  NULL,
  cancelled_by              BIGINT UNSIGNED NULL,
  cancel_reason             VARCHAR(250) NULL,
  created_at                DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by                BIGINT UNSIGNED NOT NULL,
  updated_at                DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  updated_by                BIGINT UNSIGNED NULL,
  CONSTRAINT uk_ip_admissions_no UNIQUE (campus_id, ip_no),
  CONSTRAINT uk_ip_admissions_request UNIQUE (request_id),
  CONSTRAINT fk_ip_admissions_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_ip_admissions_patients FOREIGN KEY (patient_id) REFERENCES patients (id),
  CONSTRAINT fk_ip_admissions_requests FOREIGN KEY (request_id) REFERENCES consultation_admission_requests (id),
  CONSTRAINT fk_ip_admissions_visits FOREIGN KEY (visit_id) REFERENCES op_visits (id),
  CONSTRAINT fk_ip_admissions_departments FOREIGN KEY (department_id) REFERENCES departments (id),
  CONSTRAINT fk_ip_admissions_admitting FOREIGN KEY (admitting_doctor_id) REFERENCES doctors (id),
  CONSTRAINT fk_ip_admissions_consultant FOREIGN KEY (consultant_doctor_id) REFERENCES doctors (id),
  CONSTRAINT fk_ip_admissions_relationships FOREIGN KEY (attender_relationship_id) REFERENCES relationships (id),
  CONSTRAINT fk_ip_admissions_created_by FOREIGN KEY (created_by) REFERENCES users (id),
  INDEX idx_ip_admissions_patient (patient_id, admitted_at),
  INDEX idx_ip_admissions_status (campus_id, status, admitted_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE ip_admission_documents (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  admission_id BIGINT UNSIGNED NOT NULL,
  kind         VARCHAR(24)  NOT NULL,                 -- CONSENT, PATIENT_ID, INSURANCE, INITIAL_ASSESSMENT, DOCTOR_NOTES, DECLARATION
  received_at  DATETIME(3)  NULL,                     -- NULL = not received yet
  received_by  BIGINT UNSIGNED NULL,
  remarks      VARCHAR(250) NULL,
  CONSTRAINT uk_ip_admission_documents UNIQUE (admission_id, kind),
  CONSTRAINT fk_ip_admission_documents_admissions FOREIGN KEY (admission_id) REFERENCES ip_admissions (id),
  CONSTRAINT fk_ip_admission_documents_users FOREIGN KEY (received_by) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

ALTER TABLE consultation_admission_requests
  ADD COLUMN handled_at     DATETIME(3)  NULL AFTER status,
  ADD COLUMN handled_by     BIGINT UNSIGNED NULL AFTER handled_at,
  ADD COLUMN decline_reason VARCHAR(250) NULL AFTER handled_by,
  ADD CONSTRAINT fk_admission_requests_handled_by FOREIGN KEY (handled_by) REFERENCES users (id);

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('IP.ACCESS',                'MODULE', 'Open the IP module'),
  ('IP.REQUEST.ACCESS',        'IP', 'Open the Admission requests page'),
  ('IP.REQUEST.VIEW',          'IP', 'See the admission requests the doctors raised in the consultation'),
  ('IP.REQUEST.EDIT',          'IP', 'Decline an admission request with a reason'),
  ('IP.ADMISSION.ACCESS',      'IP', 'Open the Admissions pages'),
  ('IP.ADMISSION.VIEW',        'IP', 'View admissions and their documents checklist (every read is audited)'),
  ('IP.ADMISSION.ADD',         'IP', 'Admit a patient (with or without a doctor''s request)'),
  ('IP.ADMISSION.EDIT',        'IP', 'Change the details of an admission and tick its documents'),
  ('IP.ADMISSION.PRINT',       'IP', 'Print the admission form'),
  ('IP.ADMISSION.CANCEL.ADD',  'IP', 'Cancel an admission made by mistake');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('IP.ACCESS', 'IP.REQUEST.ACCESS', 'IP.REQUEST.VIEW', 'IP.REQUEST.EDIT', 'IP.ADMISSION.ACCESS', 'IP.ADMISSION.VIEW', 'IP.ADMISSION.ADD', 'IP.ADMISSION.EDIT', 'IP.ADMISSION.PRINT', 'IP.ADMISSION.CANCEL.ADD')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
