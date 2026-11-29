-- 0089_create_consultation_booking.sql
-- Clinic, consultation booking at registration (doc/plan/design-clinic-consultation-registration.md, decisions of 2026-11-29).
-- What/why: the register form also books the consultation: doctor, session, token or time slot, fees, and the payment taken at the desk.
--             doctors                  the doctor master; optional link to a login (users), one login per doctor
--             consultation_sessions    the sessions of the day (Morning, Evening), with times
--             doctor_schedules         per doctor + weekday + session: TOKEN (max tokens) or SLOT (minutes), so token / slot is chosen per doctor and session
--             consultation_fees        the fee master: fee type + doctor (or all) + patient category (or all) + effective-from date. Rows are never
--                                      edited: a change is a new row with a later effective date, so old visits keep the history
--             consultation_settings    one row per campus: free revisit days, days a visit can be booked ahead, walk-in over the token limit
--             op_visits                the booking (visit number from the OP_VISIT series), with the fees as charged that day (snapshots)
--             op_token_counters        the last token per doctor + date + session, bumped in the booking transaction (no MAX()+1)
--             visit_payments           payments taken for a visit (cash / UPI / card), append-only; receipt number from the PAYMENT series
--           A token or a slot can be taken once: unique keys on op_visits. Money is DECIMAL(10,2). Nothing here is deleted.
--           doctors.photo_file_name: a plain upload like patient photos (migration 0088), kept in protected storage.
--           Rights: CLINIC.DOCTOR.* , CLINIC.FEE.* (Access / View / Add; the fee master is append-only so there is no Edit), CLINIC.CONSULT.*
--           (Access / View / Edit: sessions, schedules and settings), VISIT.* (Access / View / Add) and VISIT.PAYMENT.ADD (take a payment).
-- Tables: doctors, consultation_sessions, doctor_schedules, consultation_fees, consultation_settings, op_visits, op_token_counters,
--         visit_payments (create); permissions, role_permissions (insert rows)

CREATE TABLE doctors (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id        BIGINT UNSIGNED NOT NULL,
  full_name        VARCHAR(120) NOT NULL,
  qualification    VARCHAR(150) NULL,
  speciality       VARCHAR(100) NULL,
  registration_no  VARCHAR(40)  NULL,                -- medical council registration number
  mobile_no        VARCHAR(15)  NULL,
  user_id          BIGINT UNSIGNED NULL,             -- optional login of this doctor; one login belongs to at most one doctor
  photo_file_name  VARCHAR(60)  NULL,
  is_active        TINYINT(1)   NOT NULL DEFAULT 1,
  created_at       DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at       DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by       BIGINT UNSIGNED NULL,
  updated_by       BIGINT UNSIGNED NULL,
  CONSTRAINT uk_doctors_user UNIQUE (user_id),
  CONSTRAINT uk_doctors_campus_registration UNIQUE (campus_id, registration_no),
  CONSTRAINT fk_doctors_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_doctors_users FOREIGN KEY (user_id) REFERENCES users (id),
  INDEX idx_doctors_campus_active (campus_id, is_active, full_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE consultation_sessions (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id   BIGINT UNSIGNED NOT NULL,
  code        VARCHAR(10)  NOT NULL,
  name        VARCHAR(60)  NOT NULL,
  start_time  TIME         NOT NULL,
  end_time    TIME         NOT NULL,
  is_active   TINYINT(1)   NOT NULL DEFAULT 1,
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NULL,
  updated_by  BIGINT UNSIGNED NULL,
  CONSTRAINT uk_consultation_sessions_code UNIQUE (campus_id, code),
  CONSTRAINT uk_consultation_sessions_name UNIQUE (campus_id, name),
  CONSTRAINT fk_consultation_sessions_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT chk_consultation_sessions_times CHECK (end_time > start_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE doctor_schedules (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  doctor_id     BIGINT UNSIGNED NOT NULL,
  weekday       TINYINT UNSIGNED NOT NULL,           -- 1 = Monday ... 7 = Sunday
  session_id    BIGINT UNSIGNED NOT NULL,
  booking_mode  ENUM('TOKEN','SLOT') NOT NULL,
  max_tokens    SMALLINT UNSIGNED NULL,              -- TOKEN: how many tokens the session gives
  slot_minutes  SMALLINT UNSIGNED NULL,              -- SLOT: the length of one appointment
  is_active     TINYINT(1)   NOT NULL DEFAULT 1,
  created_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by    BIGINT UNSIGNED NULL,
  updated_by    BIGINT UNSIGNED NULL,
  CONSTRAINT uk_doctor_schedules_day UNIQUE (doctor_id, weekday, session_id),
  CONSTRAINT fk_doctor_schedules_doctors FOREIGN KEY (doctor_id) REFERENCES doctors (id),
  CONSTRAINT fk_doctor_schedules_sessions FOREIGN KEY (session_id) REFERENCES consultation_sessions (id),
  CONSTRAINT chk_doctor_schedules_weekday CHECK (weekday BETWEEN 1 AND 7),
  CONSTRAINT chk_doctor_schedules_mode CHECK (
    (booking_mode = 'TOKEN' AND max_tokens IS NOT NULL AND max_tokens > 0 AND slot_minutes IS NULL)
    OR (booking_mode = 'SLOT' AND slot_minutes IS NOT NULL AND slot_minutes >= 5 AND max_tokens IS NULL)
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE consultation_fees (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id      BIGINT UNSIGNED NOT NULL,
  fee_type       ENUM('REGISTRATION','CONSULTATION_NEW','CONSULTATION_REVISIT') NOT NULL,
  doctor_id      BIGINT UNSIGNED NULL,               -- NULL = every doctor (always NULL for REGISTRATION)
  category_id    BIGINT UNSIGNED NULL,               -- NULL = every patient category
  amount         DECIMAL(10,2) NOT NULL,
  effective_from DATE         NOT NULL,
  -- NULL is not a value in a unique key, so "every doctor / every category" is stored as 0 here for the key below.
  doctor_key     BIGINT UNSIGNED GENERATED ALWAYS AS (IFNULL(doctor_id, 0)) STORED,
  category_key   BIGINT UNSIGNED GENERATED ALWAYS AS (IFNULL(category_id, 0)) STORED,
  created_at     DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by     BIGINT UNSIGNED NULL,
  CONSTRAINT uk_consultation_fees_scope UNIQUE (campus_id, fee_type, doctor_key, category_key, effective_from),
  CONSTRAINT fk_consultation_fees_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_consultation_fees_doctors FOREIGN KEY (doctor_id) REFERENCES doctors (id),
  CONSTRAINT fk_consultation_fees_categories FOREIGN KEY (category_id) REFERENCES patient_categories (id),
  CONSTRAINT chk_consultation_fees_amount CHECK (amount >= 0),
  CONSTRAINT chk_consultation_fees_registration CHECK (fee_type <> 'REGISTRATION' OR doctor_id IS NULL),
  INDEX idx_consultation_fees_lookup (campus_id, fee_type, effective_from)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE consultation_settings (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id          BIGINT UNSIGNED NOT NULL,
  free_revisit_days  SMALLINT UNSIGNED NOT NULL DEFAULT 0,   -- a revisit within this many days of the last visit with the same doctor costs nothing (0 = off)
  book_ahead_days    SMALLINT UNSIGNED NOT NULL DEFAULT 0,   -- how many days ahead a visit can be booked (0 = today only)
  allow_over_limit   TINYINT(1)   NOT NULL DEFAULT 0,        -- allow a walk-in token beyond the session's maximum (needs its own right)
  created_at         DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at         DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  updated_by         BIGINT UNSIGNED NULL,
  CONSTRAINT uk_consultation_settings_campus UNIQUE (campus_id),
  CONSTRAINT fk_consultation_settings_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE op_visits (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id        BIGINT UNSIGNED NOT NULL,
  visit_no         VARCHAR(20)  NOT NULL,
  patient_id       BIGINT UNSIGNED NOT NULL,
  doctor_id        BIGINT UNSIGNED NOT NULL,
  visit_date       DATE         NOT NULL,
  session_id       BIGINT UNSIGNED NOT NULL,
  booking_mode     ENUM('TOKEN','SLOT') NOT NULL,
  token_no         SMALLINT UNSIGNED NULL,
  slot_start       TIME         NULL,
  slot_end         TIME         NULL,
  visit_type       ENUM('NEW','REVISIT') NOT NULL,
  category_id      BIGINT UNSIGNED NOT NULL,          -- the patient's category when the fee was worked out
  registration_fee DECIMAL(10,2) NOT NULL DEFAULT 0,
  consultation_fee DECIMAL(10,2) NOT NULL DEFAULT 0,
  total_amount     DECIMAL(10,2) NOT NULL DEFAULT 0,
  status           ENUM('BOOKED','COMPLETED','CANCELLED') NOT NULL DEFAULT 'BOOKED',
  created_at       DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by       BIGINT UNSIGNED NOT NULL,
  CONSTRAINT uk_op_visits_campus_no UNIQUE (campus_id, visit_no),
  CONSTRAINT uk_op_visits_token UNIQUE (doctor_id, visit_date, session_id, token_no),
  CONSTRAINT uk_op_visits_slot UNIQUE (doctor_id, visit_date, slot_start),
  CONSTRAINT fk_op_visits_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_op_visits_patients FOREIGN KEY (patient_id) REFERENCES patients (id),
  CONSTRAINT fk_op_visits_doctors FOREIGN KEY (doctor_id) REFERENCES doctors (id),
  CONSTRAINT fk_op_visits_sessions FOREIGN KEY (session_id) REFERENCES consultation_sessions (id),
  CONSTRAINT fk_op_visits_categories FOREIGN KEY (category_id) REFERENCES patient_categories (id),
  CONSTRAINT fk_op_visits_created_by FOREIGN KEY (created_by) REFERENCES users (id),
  CONSTRAINT chk_op_visits_booking CHECK (
    (booking_mode = 'TOKEN' AND token_no IS NOT NULL AND slot_start IS NULL AND slot_end IS NULL)
    OR (booking_mode = 'SLOT' AND token_no IS NULL AND slot_start IS NOT NULL AND slot_end IS NOT NULL)
  ),
  CONSTRAINT chk_op_visits_amounts CHECK (registration_fee >= 0 AND consultation_fee >= 0 AND total_amount = registration_fee + consultation_fee),
  INDEX idx_op_visits_patient (patient_id, visit_date),
  INDEX idx_op_visits_day (campus_id, visit_date, doctor_id, session_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE op_token_counters (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  doctor_id   BIGINT UNSIGNED NOT NULL,
  visit_date  DATE         NOT NULL,
  session_id  BIGINT UNSIGNED NOT NULL,
  last_token  SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  CONSTRAINT uk_op_token_counters_scope UNIQUE (doctor_id, visit_date, session_id),
  CONSTRAINT fk_op_token_counters_doctors FOREIGN KEY (doctor_id) REFERENCES doctors (id),
  CONSTRAINT fk_op_token_counters_sessions FOREIGN KEY (session_id) REFERENCES consultation_sessions (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE visit_payments (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id    BIGINT UNSIGNED NOT NULL,
  visit_id     BIGINT UNSIGNED NOT NULL,
  receipt_no   VARCHAR(20)  NOT NULL,
  amount       DECIMAL(10,2) NOT NULL,
  mode         ENUM('CASH','UPI','CARD') NOT NULL,
  reference    VARCHAR(40)  NULL,                    -- UPI transaction id / card approval code; never a full card number
  received_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  received_by  BIGINT UNSIGNED NOT NULL,
  CONSTRAINT uk_visit_payments_receipt UNIQUE (campus_id, receipt_no),
  CONSTRAINT fk_visit_payments_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_visit_payments_visits FOREIGN KEY (visit_id) REFERENCES op_visits (id),
  CONSTRAINT fk_visit_payments_received_by FOREIGN KEY (received_by) REFERENCES users (id),
  CONSTRAINT chk_visit_payments_amount CHECK (amount > 0),
  INDEX idx_visit_payments_visit (visit_id),
  INDEX idx_visit_payments_day (campus_id, received_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('CLINIC.DOCTOR.ACCESS',  'CLINIC', 'Open the Doctors menu'),
  ('CLINIC.DOCTOR.VIEW',    'CLINIC', 'View doctors'),
  ('CLINIC.DOCTOR.ADD',     'CLINIC', 'Create doctors'),
  ('CLINIC.DOCTOR.EDIT',    'CLINIC', 'Edit and deactivate doctors, change a doctor photo'),
  ('CLINIC.FEE.ACCESS',     'CLINIC', 'Open the Consultation fees menu'),
  ('CLINIC.FEE.VIEW',       'CLINIC', 'View consultation and registration fees'),
  ('CLINIC.FEE.ADD',        'CLINIC', 'Set a new fee (fees are never edited: a change is a new row from a date)'),
  ('CLINIC.CONSULT.ACCESS', 'CLINIC', 'Open the Consultation settings menu'),
  ('CLINIC.CONSULT.VIEW',   'CLINIC', 'View sessions, doctor schedules and consultation settings'),
  ('CLINIC.CONSULT.EDIT',   'CLINIC', 'Change sessions, doctor schedules and consultation settings'),
  ('VISIT.ACCESS',          'VISIT',  'Open the OP visits menu'),
  ('VISIT.VIEW',            'VISIT',  'View OP visits'),
  ('VISIT.ADD',             'VISIT',  'Book an OP visit (consultation) for a patient'),
  ('VISIT.OVERLIMIT.ADD',   'VISIT',  'Book a token beyond the session limit when the setting allows it'),
  ('VISIT.PAYMENT.ADD',     'VISIT',  'Take a payment (cash, UPI, card) for a visit');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN (
  'CLINIC.DOCTOR.ACCESS', 'CLINIC.DOCTOR.VIEW', 'CLINIC.DOCTOR.ADD', 'CLINIC.DOCTOR.EDIT',
  'CLINIC.FEE.ACCESS', 'CLINIC.FEE.VIEW', 'CLINIC.FEE.ADD',
  'CLINIC.CONSULT.ACCESS', 'CLINIC.CONSULT.VIEW', 'CLINIC.CONSULT.EDIT',
  'VISIT.ACCESS', 'VISIT.VIEW', 'VISIT.ADD', 'VISIT.OVERLIMIT.ADD', 'VISIT.PAYMENT.ADD')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');

-- Reception books and takes payments; the doctor sees the visits. (New roles are created by the seed; these two exist already
-- on a database that ran the seed after the clinic foundation. A missing role simply gets no rows here, and the seed grants them.)
INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('VISIT.ACCESS', 'VISIT.VIEW', 'VISIT.ADD', 'VISIT.PAYMENT.ADD')
WHERE r.code = 'RECEPTIONIST';

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('VISIT.ACCESS', 'VISIT.VIEW')
WHERE r.code = 'DOCTOR';
