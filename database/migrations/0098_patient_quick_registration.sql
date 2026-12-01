-- Quick registration from the Appointment screen: only the name and the mobile number are mandatory there, so the date of birth,
-- gender and category of a patient (and the category copied onto a visit) may be unknown until the front desk completes the record
-- from the patient file. A full registration still asks for all of them (the register form and its zod schema are unchanged).
-- Touches: patients, op_visits. Existing rows keep their values; nothing is dropped.

ALTER TABLE patients
  MODIFY COLUMN date_of_birth DATE NULL,
  MODIFY COLUMN gender ENUM('MALE','FEMALE','OTHER') NULL,
  MODIFY COLUMN category_id BIGINT UNSIGNED NULL;

ALTER TABLE op_visits
  MODIFY COLUMN category_id BIGINT UNSIGNED NULL;
