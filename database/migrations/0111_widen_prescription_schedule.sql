-- A medicine can now be given in steps, for example "1-0-1 for 3 days, then 1-0-0 for 5 days". The steps are kept in the two existing text
-- columns, joined with " → " (frequency "1-0-1 → 1-0-0", duration "3 days → 5 days"), so a one-step line is stored exactly as before.
-- They only need to be longer for that. Existing rows are unchanged.
-- Tables: consultation_prescriptions (frequency, duration widened from 50 to 250 characters)

ALTER TABLE consultation_prescriptions
  MODIFY COLUMN frequency VARCHAR(250) NULL,
  MODIFY COLUMN duration  VARCHAR(250) NULL;
