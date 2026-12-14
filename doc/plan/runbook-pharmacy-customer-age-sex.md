# Runbook: pharmacy counter customer age and sex (migration 0153)

For the administrator. Migration `0153_pharmacy_sale_customer_age_sex.sql` adds two nullable columns to `pharmacy_sales`: `customer_age` (whole years) and `customer_sex` (MALE / FEMALE / OTHER). No row is changed and nothing is converted.

**Release together with the code:** a counter sale now needs the customer's name and mobile number (age and sex are optional). Sales made earlier keep their data; opening an old counter sale for edit asks for the missing mobile number.

## Steps
1. Back up the database.
2. Restore the backup into a separate database, point a `.env` at it, run `npm run db:migrate` there (applies 0153 only).
3. Check: `SHOW COLUMNS FROM pharmacy_sales LIKE 'customer_%';` shows `customer_age tinyint unsigned NULL` and `customer_sex enum('MALE','FEMALE','OTHER') NULL`.
4. Drop the copy. Confirm a fresh backup, then run `npm run db:migrate` on `chams`.
5. Smoke test: make a counter sale with name, mobile, age and sex; open it, print it (the document shows Age / Sex), edit it.
