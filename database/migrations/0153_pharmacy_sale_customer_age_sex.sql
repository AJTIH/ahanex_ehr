-- 0153_pharmacy_sale_customer_age_sex.sql
-- Pharmacy counter sale: the customer's age and sex are kept with the sale.
-- What/why: a counter customer who is not a registered patient is typed on the sale (customer_name, customer_mobile since 0096). The counter now also asks
--           for the age (whole years) and the sex, and makes the name and the mobile number mandatory (a rule of the service and the screen, not of the
--           table: sales made before this change have no mobile number, so the columns stay nullable).
--   pharmacy_sales   + customer_age TINYINT UNSIGNED NULL  (0 to 130, checked by the service)
--                    + customer_sex ENUM('MALE','FEMALE','OTHER') NULL  (the same values as patients.gender)
-- Existing rows: none are changed (both new columns are NULL for every sale made so far).
-- No refusal guards: nothing is converted. Run it on a COPY first (doc/plan/runbook-pharmacy-customer-age-sex.md), then on production.
-- Tables: pharmacy_sales (alter)

ALTER TABLE pharmacy_sales
  ADD COLUMN customer_age TINYINT UNSIGNED NULL AFTER customer_mobile,
  ADD COLUMN customer_sex ENUM('MALE','FEMALE','OTHER') NULL AFTER customer_age;
