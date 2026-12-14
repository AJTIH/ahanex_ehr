-- 0149_drop_stock_batch_quantity.sql  (PENDING - deliberately NOT in database/migrations/)
-- Purchase & Pharmacy, Slice 1, Task 9. The old central quantity, no longer read or written by the code since 0147.
-- DO NOT run this with the other migrations. Move it into database/migrations/ (and run npm run db:migrate) ONLY when ALL are true:
--   1. 0146-0148 are applied on the real data and database/ops/verify-stock-unification.sql returned zero rows (apart from warn_ rows);
--   2. the new code has run for a verification period without stock problems;
--   3. a fresh database backup exists (dropping a column cannot be undone).
-- department_stock_ledger_old is KEPT on purpose (history copied by 0147); it is not dropped here. Drop it only on the owner's explicit say-so.
ALTER TABLE stock_batches DROP COLUMN qty_on_hand;
