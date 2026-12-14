-- Direct (walk-in) bills carry the patient's age, sex and address as well as the name and mobile number.
--   bills.walk_in_age      age in years (0-130), NULL when not given
--   bills.walk_in_sex      MALE | FEMALE | OTHER, NULL when not given
--   bills.walk_in_address  free-text address, NULL when not given
-- Tables: bills (three nullable columns added; existing bills are unchanged)

ALTER TABLE bills
  ADD COLUMN walk_in_age     TINYINT UNSIGNED NULL AFTER walk_in_mobile,
  ADD COLUMN walk_in_sex     ENUM('MALE','FEMALE','OTHER') NULL AFTER walk_in_age,
  ADD COLUMN walk_in_address VARCHAR(255) NULL AFTER walk_in_sex;
