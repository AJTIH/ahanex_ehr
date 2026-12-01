-- 0106_patient_reference_documents.sql
-- Clinic, patient registration form (owner request 2026-12-01): tab 3 gets a separate "Reference documents" section whose files are saved with
-- the visit the registration books (the visit id), next to the per-type document list.
-- Needs 0104 (patient_documents) and the op_visits table applied first.
-- What/why: patient_documents.visit_id links a document to the visit it was saved with (NULL for the patient's own documents: ID proof, address
--           proof ...). doc_type gets REFERENCE for those visit documents. The patient is still the owner (patient_id), so the documents also
--           show on the patient record; the visit number is shown beside a reference document.
-- Tables: patient_documents (add column, extend ENUM, add foreign key and index)

ALTER TABLE patient_documents
  MODIFY COLUMN doc_type ENUM('ID_PROOF','ADDRESS_PROOF','REFERRAL_LETTER','PREVIOUS_REPORT','OTHER','REFERENCE') NOT NULL,
  ADD COLUMN visit_id BIGINT UNSIGNED NULL AFTER patient_id,
  ADD CONSTRAINT fk_patient_documents_visits FOREIGN KEY (visit_id) REFERENCES op_visits (id),
  ADD INDEX idx_patient_documents_visit (visit_id);
