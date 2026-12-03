-- 0109_assessment_pregnancy.sql
-- Clinic, Emr: the pregnancy section of the OP initial assessment (a conditional section: shown for female patients only).
-- What/why: initial_assessments gets the pregnancy fields: whether screening applies, the status, LMP, EDD, gravida / para / living children /
--           abortions, previous complications (with details), high-risk flag, the pregnancy test with its date and remarks.
--           The gestational age is calculated on screen from the LMP and is not stored. The EDD is calculated from the LMP (LMP + 280 days)
--           unless the nurse types another date.
-- Tables: initial_assessments (alter)

ALTER TABLE initial_assessments
  ADD COLUMN preg_applicable          ENUM('YES','NO') NULL,
  ADD COLUMN preg_status              ENUM('NOT_PREGNANT','PREGNANT','POSSIBLY_PREGNANT','UNKNOWN','NOT_APPLICABLE') NULL,
  ADD COLUMN preg_lmp                 DATE NULL,
  ADD COLUMN preg_edd                 DATE NULL,
  ADD COLUMN preg_gravida             TINYINT UNSIGNED NULL,
  ADD COLUMN preg_para                TINYINT UNSIGNED NULL,
  ADD COLUMN preg_living_children     TINYINT UNSIGNED NULL,
  ADD COLUMN preg_abortions           TINYINT UNSIGNED NULL,
  ADD COLUMN preg_complications       ENUM('YES','NO') NULL,
  ADD COLUMN preg_complications_details VARCHAR(500) NULL,
  ADD COLUMN preg_high_risk           ENUM('YES','NO','UNKNOWN') NULL,
  ADD COLUMN preg_test                ENUM('POSITIVE','NEGATIVE','NOT_DONE') NULL,
  ADD COLUMN preg_test_date           DATE NULL,
  ADD COLUMN preg_remarks             VARCHAR(1000) NULL;
