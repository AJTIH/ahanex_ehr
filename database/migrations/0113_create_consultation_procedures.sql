-- Procedure requests in the consultation: the doctor asks for procedures from the Procedure master (physiotherapy, dressing, a blood test, ...)
-- with a schedule (once, daily, twice a day, alternate days, after the medication, ...), the number of days or sessions and instructions.
-- Same lifecycle as the diagnoses and the prescription lines: replaced as a whole on every draft save while the consultation is IN_PROGRESS,
-- locked once it is COMPLETED. The billing screens read these lines as pending requests (a later step).
-- Each doctor can also mark favourite procedures (the heart); the consultation shows them at the top of the Procedure card as tick boxes.
-- Tables: consultation_procedures, doctor_favorite_procedures (create)

CREATE TABLE IF NOT EXISTS consultation_procedures (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  consultation_id  BIGINT UNSIGNED NOT NULL,
  line_no          INT UNSIGNED NOT NULL,
  procedure_id     BIGINT UNSIGNED NOT NULL,
  schedule         VARCHAR(20)  NOT NULL,          -- ONCE, DAILY, TWICE_DAILY, ... (the list is in the app: consultation constants)
  sessions         INT UNSIGNED NULL,              -- days or sessions asked for
  instructions     VARCHAR(250) NULL,
  CONSTRAINT uk_consultation_procedures_line UNIQUE (consultation_id, line_no),
  CONSTRAINT fk_consultation_procedures_consultations FOREIGN KEY (consultation_id) REFERENCES consultations (id),
  CONSTRAINT fk_consultation_procedures_procedures FOREIGN KEY (procedure_id) REFERENCES procedures (id),
  INDEX idx_consultation_procedures_procedure (procedure_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS doctor_favorite_procedures (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id     BIGINT UNSIGNED NOT NULL,
  doctor_id     BIGINT UNSIGNED NOT NULL,
  procedure_id  BIGINT UNSIGNED NOT NULL,
  created_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT uk_doctor_favorite_procedures UNIQUE (doctor_id, procedure_id),
  CONSTRAINT fk_doctor_favorite_procedures_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_doctor_favorite_procedures_doctors FOREIGN KEY (doctor_id) REFERENCES doctors (id),
  CONSTRAINT fk_doctor_favorite_procedures_procedures FOREIGN KEY (procedure_id) REFERENCES procedures (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
