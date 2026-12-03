-- 0108_assessment_allergy_details_per_type.sql
-- Clinic, Emr: the initial assessment asks about medicine (drug), food and other-substance allergies as three separate answers, and a "Yes" needs
-- its own name (the medicine, the food, the substance). The one shared allergy_details box of 0107 is replaced by one per type.
-- What/why: initial_assessments gets allergy_drug_details, allergy_food_details, allergy_other_details. Any text already in allergy_details is
--           copied to the first type that was answered YES (drug, then food, then other) and the old column is dropped.
-- Tables: initial_assessments (alter)

ALTER TABLE initial_assessments
  ADD COLUMN allergy_drug_details  VARCHAR(500) NULL AFTER allergy_other,
  ADD COLUMN allergy_food_details  VARCHAR(500) NULL AFTER allergy_drug_details,
  ADD COLUMN allergy_other_details VARCHAR(500) NULL AFTER allergy_food_details;

UPDATE initial_assessments
   SET allergy_drug_details  = CASE WHEN allergy_drug = 'YES' THEN allergy_details END,
       allergy_food_details  = CASE WHEN allergy_drug <> 'YES' AND allergy_food = 'YES' THEN allergy_details END,
       allergy_other_details = CASE WHEN allergy_drug <> 'YES' AND allergy_food <> 'YES' AND allergy_other = 'YES' THEN allergy_details END
 WHERE allergy_details IS NOT NULL;

ALTER TABLE initial_assessments DROP COLUMN allergy_details;
