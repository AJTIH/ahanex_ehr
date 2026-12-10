-- 0130_ip_admissions_bystander.sql
-- Renames the admission's "attender" columns to "bystander" (the hospital's word). Data and the foreign key to
-- relationships are kept; RENAME COLUMN is a metadata change and MySQL updates the constraint itself.
-- Touches: ip_admissions.

ALTER TABLE ip_admissions
  RENAME COLUMN attender_name TO bystander_name,
  RENAME COLUMN attender_relationship_id TO bystander_relationship_id,
  RENAME COLUMN attender_mobile TO bystander_mobile,
  RENAME COLUMN attender_address TO bystander_address;
