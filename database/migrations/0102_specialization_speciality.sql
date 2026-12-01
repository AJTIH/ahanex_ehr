-- A doctor specialization (Physician, Surgeon, ...) belongs to a speciality (General Medicine, Surgery, ...), so the doctor form can offer
-- the specializations of the speciality it picked. Optional in the database so the specializations created before this link exist
-- without one; the Specializations screen asks for it on every save.
-- Tables: doctor_specializations (add speciality_id)

ALTER TABLE doctor_specializations
  ADD COLUMN speciality_id BIGINT UNSIGNED NULL AFTER campus_id,
  ADD CONSTRAINT fk_doctor_specializations_specialities FOREIGN KEY (speciality_id) REFERENCES specialities (id);
