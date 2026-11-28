-- 0023_renumber_department_codes.sql
-- What/why: department codes are now issued by the server (DEP0001, DEP0002 ... from document_sequences, migration 0022).
--           The rows created before that (the seeded ADMIN, HR, IT, FIN, MAINT) get the same kind of code, numbered in
--           the order they were created, and the DEPARTMENT counter is moved past them so the next new department
--           continues the series. A row that already has a generated code is left alone, so this is safe to run twice.
--           Department ids and every reference to them are unchanged; only the visible code changes. Old audit
--           summaries keep the old code as history.
-- Tables: departments (UPDATE code), document_sequences (upsert the DEPARTMENT counter)

UPDATE departments d
JOIN (
  SELECT d2.id,
         COALESCE(s.last_number, 0) + ROW_NUMBER() OVER (PARTITION BY o.campus_id ORDER BY d2.id) AS n
    FROM departments d2
    JOIN organizations o ON o.id = d2.organization_id
    LEFT JOIN document_sequences s
           ON s.campus_id = o.campus_id AND s.document_type = 'DEPARTMENT' AND s.sequence_year = 0
   WHERE d2.code NOT REGEXP '^DEP[0-9]{4,}$'
) x ON x.id = d.id
SET d.code = CONCAT('DEP', LPAD(x.n, 4, '0'));

INSERT INTO document_sequences (campus_id, document_type, sequence_year, last_number)
SELECT o.campus_id, 'DEPARTMENT', 0, MAX(CAST(SUBSTRING(d.code, 4) AS UNSIGNED))
  FROM departments d
  JOIN organizations o ON o.id = d.organization_id
 WHERE d.code REGEXP '^DEP[0-9]{4,}$'
 GROUP BY o.campus_id
ON DUPLICATE KEY UPDATE last_number = GREATEST(last_number, VALUES(last_number));
