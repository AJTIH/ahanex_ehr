# Domain notes — Clinic

Source: `design_templates/basic_clinic_management_system_requirements.md` (initial requirements draft, not an approved specification).
Plan: [`plan-patient-registration.md`](./plan-patient-registration.md). Open points are in [`open-questions.md`](./open-questions.md) (section "Clinic").

## Vocabulary

| Term | Meaning in this system |
| --- | --- |
| **Patient** | One person, one record, for life (`patients`). A revisit never creates a second record. |
| **UHID** | The patient's permanent number, issued once on registration from `document_sequences` (type `PATIENT_UHID`), unique per campus, never reused. Format `<prefix><zero-padded number>`, default `UH0000001` (open decision D3). |
| **Campus** | The code's name for the clinic / branch. One campus now; every patient row carries `campus_id`, so more branches later need more campus rows, not a schema change. |
| **Visit (OP visit)** | One consultation of a patient with a doctor, with its own visit number. Later module; it will link to the patient by id. |
| **Revisit** | A new visit for an existing patient. It retrieves the patient by UHID and creates a visit only. |
| **Category** | The group a patient is registered under (General, Senior citizen, Staff, Insured). A master list. |
| **Emergency contact** | Who to call, with a relationship from the Relationships master. The primary one is editable on the patient form. |
| **Allergy** | What the patient is allergic to, with reaction and severity. Resolved allergies are deactivated, never deleted. |
| **Medical history** | Free text on the patient record in this release. Structured problem lists are a later decision. |
| **Duplicate** | A patient who may be the same person as the one being registered. Strong = same mobile and the same or a similar name (must be confirmed). Possible = same name and birth date, or same mobile with a different name (a family may share a phone). Never merged automatically. |
| **Estimated date of birth** | When only an age is known, the birth date is stored as 1 January of the birth year and flagged `dob_is_estimated`. Age is always computed, never stored. |

## Rules worth remembering

- Registration, edit and search need `PATIENT.*` rights; allergies and medical history need `PATIENT.CLINICAL.EDIT`; deactivating needs `PATIENT.DEACTIVATE`. Reception cannot edit clinical data.
- Opening a patient record is audited. Audit rows name the patient by UHID and list changed field names, never names, numbers or clinical text.
- Patients, contacts and allergies are never deleted. An address change adds a new row; the old one stays as history.
- Mobile numbers are stored as 10 digits (a leading +91, 91 or 0 is dropped). Names are searched on a normalized lower-case form.
- Name search is a word-prefix search; each word needs at least 3 letters (full-text index minimum).

## Later modules (outline only, from the requirements)

OP visits and consultation, procedure billing and payments, pharmacy purchase and sales, inventory with batch-wise stock and a stock ledger, reports and dashboard. Each gets its own plan. Business decisions still to confirm before they are designed: separate or consolidated billing, pharmacy operation (prescription and counter sales), and the consultation workflow (requirements §8).
