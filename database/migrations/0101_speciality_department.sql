-- A speciality (General Medicine, Surgery, ...) belongs to a department of the Department master (Settings -> Departments), so the clinical
-- speciality list can be tied back to the organisation's own departments. Optional in the database so the specialities created before this
-- link exist without one; the Specialities screen asks for it on every save.
-- Tables: specialities (add department_id)

ALTER TABLE specialities
  ADD COLUMN department_id BIGINT UNSIGNED NULL AFTER campus_id,
  ADD CONSTRAINT fk_specialities_departments FOREIGN KEY (department_id) REFERENCES departments (id);
