-- 0030_unique_document_category_number.sql
-- What/why: two master categories must never share a number, because the number is the code users see (QMT-03).
--           0029 gave category_no only a plain index and relied on document_sequences. That holds for the app, but the
--           seed list numbers categories by position, so a later edit of that list could repeat a number the app had
--           already issued. This key makes the database refuse it.
--           category_no is NULL on sub and nested categories (levels 2 and 3). MySQL does not compare NULLs in a unique
--           key, so those rows are not affected: that is intended here, the rule applies to master categories only.
--           (database-standard 5.9 warns that a nullable column in a unique key allows duplicates; here the only
--           duplicates it allows are the NULLs of rows that have no number at all.)
--           Approved by the product owner on 2026-11-19.
-- Tables: document_categories (unique key replaces the plain index on campus_id, category_no)

ALTER TABLE document_categories
  ADD CONSTRAINT uk_document_categories_number UNIQUE (campus_id, category_no),
  DROP INDEX idx_document_categories_number;
