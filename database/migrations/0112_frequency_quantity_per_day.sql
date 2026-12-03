-- A frequency now says how many units of the medicine one day takes (1-0-1 = 2, 1-0-1/2 = 1.5, 1/2-1/2-1/2 = 1.5, "after food if needed" = 1), so the
-- prescription can work out the quantity (units per day x days) for any frequency the clinic defines. Empty = not calculated (for example SOS).
-- The starting frequencies get their values below; frequencies the clinic added itself stay empty until someone fills them in.
-- Tables: frequencies (add qty_per_day)

ALTER TABLE frequencies ADD COLUMN qty_per_day DECIMAL(6,2) NULL AFTER name;

UPDATE frequencies SET qty_per_day = 1 WHERE code IN ('OD', 'HS') AND qty_per_day IS NULL;
UPDATE frequencies SET qty_per_day = 2 WHERE code = 'BD' AND qty_per_day IS NULL;
UPDATE frequencies SET qty_per_day = 3 WHERE code = 'TDS' AND qty_per_day IS NULL;
UPDATE frequencies SET qty_per_day = 4 WHERE code = 'QID' AND qty_per_day IS NULL;
