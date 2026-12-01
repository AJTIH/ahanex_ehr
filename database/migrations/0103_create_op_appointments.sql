-- Appointments: a token or time slot of a doctor held for a person BEFORE they are registered or visit. The Appointment screen books
-- only this record: it creates no patient and no visit and takes no fee. A new person is held by name and mobile number; a returning
-- patient is held by their patient record (patient_id). When the person arrives, the desk registers them or books the visit as usual
-- (the check-in step comes later and sets status CHECKED_IN and visit_id). A BOOKED appointment holds its token or slot exactly like a live
-- visit does: the booking code counts both, so one token or slot never goes to two people.
-- Tables: op_appointments (create)

CREATE TABLE op_appointments (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id        BIGINT UNSIGNED NOT NULL,
  doctor_id        BIGINT UNSIGNED NOT NULL,
  appointment_date DATE         NOT NULL,
  session_id       BIGINT UNSIGNED NOT NULL,
  booking_mode     ENUM('TOKEN','SLOT') NOT NULL,
  token_no         SMALLINT UNSIGNED NULL,
  slot_start       TIME         NULL,
  slot_end         TIME         NULL,
  patient_id       BIGINT UNSIGNED NULL,               -- a returning patient; NULL for a person not registered yet
  person_name      VARCHAR(120) NOT NULL,              -- as given when booked (copied from the patient for a returning one)
  mobile_no        VARCHAR(15)  NOT NULL,
  status           ENUM('BOOKED','CHECKED_IN','CANCELLED') NOT NULL DEFAULT 'BOOKED',
  visit_id         BIGINT UNSIGNED NULL,               -- set by the later check-in step
  cancel_reason    VARCHAR(250) NULL,
  cancelled_by     BIGINT UNSIGNED NULL,
  cancelled_at     DATETIME(3)  NULL,
  created_at       DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by       BIGINT UNSIGNED NOT NULL,
  -- The token or slot of a BOOKED appointment is unique; NULL (not BOOKED) is not a value in a unique key, so old rows never collide.
  held_token       SMALLINT UNSIGNED GENERATED ALWAYS AS (IF(status = 'BOOKED', token_no, NULL)) STORED,
  held_slot        TIME GENERATED ALWAYS AS (IF(status = 'BOOKED', slot_start, NULL)) STORED,
  CONSTRAINT uk_op_appointments_token UNIQUE (doctor_id, appointment_date, session_id, held_token),
  CONSTRAINT uk_op_appointments_slot UNIQUE (doctor_id, appointment_date, held_slot),
  CONSTRAINT fk_op_appointments_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_op_appointments_doctors FOREIGN KEY (doctor_id) REFERENCES doctors (id),
  CONSTRAINT fk_op_appointments_sessions FOREIGN KEY (session_id) REFERENCES consultation_sessions (id),
  CONSTRAINT fk_op_appointments_patients FOREIGN KEY (patient_id) REFERENCES patients (id),
  CONSTRAINT fk_op_appointments_visits FOREIGN KEY (visit_id) REFERENCES op_visits (id),
  CONSTRAINT fk_op_appointments_created_by FOREIGN KEY (created_by) REFERENCES users (id),
  INDEX idx_op_appointments_day (campus_id, appointment_date, doctor_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
