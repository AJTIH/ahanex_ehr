-- verify-pharmacy-returns.sql
-- Read-only checks after migration 0152 (Purchase & Pharmacy, Slice 4: pharmacy sale returns). SELECTs only: nothing here changes data.
-- Run it in the MySQL client against the database that was migrated (a copy of the real data first, then production), straight after the
-- migration (both return tables are empty then) and again from time to time once sale returns are being saved.
-- Every check returns ZERO rows when healthy; each row names the check in the check_name column.

-- 1. chk_sale_return_total_differs_from_lines: a return whose header money is not the sum of its lines (each total column against its line column;
--    total_amount = line totals + round_off). A return with no line at all also shows here.
SELECT 'chk_sale_return_total_differs_from_lines' AS check_name, r.id AS return_id, r.return_no, r.taxable_total, r.cgst_total, r.sgst_total,
       r.round_off, r.total_amount, COALESCE(SUM(l.line_total), 0) AS lines_total, COUNT(l.id) AS line_count
  FROM pharmacy_sale_returns r
  LEFT JOIN pharmacy_sale_return_lines l ON l.return_id = r.id
 GROUP BY r.id, r.return_no, r.taxable_total, r.cgst_total, r.sgst_total, r.round_off, r.total_amount
HAVING COUNT(l.id) = 0
    OR COALESCE(SUM(l.taxable_amount), 0) <> r.taxable_total
    OR COALESCE(SUM(l.cgst_amount), 0) <> r.cgst_total
    OR COALESCE(SUM(l.sgst_amount), 0) <> r.sgst_total
    OR COALESCE(SUM(l.line_total), 0) + r.round_off <> r.total_amount;

-- 2. chk_sale_return_line_not_of_sale: a return line whose sale line belongs to another sale than the return's, or whose item or batch is not the
--    sale line's own.
SELECT 'chk_sale_return_line_not_of_sale' AS check_name, l.id AS line_id, l.return_id, r.return_no, r.sale_id AS return_sale_id,
       sl.sale_id AS line_sale_id, l.item_id, sl.item_id AS sale_line_item_id, l.batch_id, sl.batch_id AS sale_line_batch_id
  FROM pharmacy_sale_return_lines l
  JOIN pharmacy_sale_returns r ON r.id = l.return_id
  JOIN pharmacy_sale_lines sl ON sl.id = l.sale_line_id
 WHERE sl.sale_id <> r.sale_id OR sl.item_id <> l.item_id OR sl.batch_id <> l.batch_id;

-- 2b. chk_sale_return_department_differs_from_sale: a return whose store (department) or campus is not the sale's own.
SELECT 'chk_sale_return_department_differs_from_sale' AS check_name, r.id AS return_id, r.return_no, r.campus_id, s.campus_id AS sale_campus_id,
       r.department_id, s.department_id AS sale_department_id
  FROM pharmacy_sale_returns r
  JOIN pharmacy_sales s ON s.id = r.sale_id
 WHERE r.department_id <> s.department_id OR r.campus_id <> s.campus_id;

-- 3. chk_sale_return_exceeds_sold: per sale line, the units returned (all returns together) are more than were sold.
SELECT 'chk_sale_return_exceeds_sold' AS check_name, sl.id AS sale_line_id, sl.sale_id, sl.quantity AS sold_quantity,
       SUM(l.quantity) AS returned_quantity
  FROM pharmacy_sale_return_lines l
  JOIN pharmacy_sale_lines sl ON sl.id = l.sale_line_id
 GROUP BY sl.id, sl.sale_id, sl.quantity
HAVING SUM(l.quantity) > sl.quantity;

-- 3b. chk_sale_return_credit_exceeds_sold: per sale line, the credited taxable amount is more than the line's taxable amount, or the credited
--     CGST or SGST is more than the line's own CGST or SGST (the sum over all returns of that line).
SELECT 'chk_sale_return_credit_exceeds_sold' AS check_name, sl.id AS sale_line_id, sl.sale_id, sl.taxable_amount, SUM(l.taxable_amount) AS credited_taxable,
       sl.cgst_amount + sl.sgst_amount AS line_tax, SUM(l.cgst_amount + l.sgst_amount) AS credited_tax
  FROM pharmacy_sale_return_lines l
  JOIN pharmacy_sale_lines sl ON sl.id = l.sale_line_id
 GROUP BY sl.id, sl.sale_id, sl.taxable_amount, sl.cgst_amount, sl.sgst_amount
HAVING SUM(l.taxable_amount) > sl.taxable_amount
    OR SUM(l.cgst_amount) > sl.cgst_amount
    OR SUM(l.sgst_amount) > sl.sgst_amount;

-- 4. chk_refund_return_of_other_sale: a refund linked to a return of a different sale (or of another campus) than the refund's own.
SELECT 'chk_refund_return_of_other_sale' AS check_name, f.id AS refund_id, f.sale_id AS refund_sale_id, f.campus_id AS refund_campus_id,
       f.return_id, r.sale_id AS return_sale_id, r.campus_id AS return_campus_id
  FROM pharmacy_refunds f
  JOIN pharmacy_sale_returns r ON r.id = f.return_id
 WHERE f.sale_id <> r.sale_id OR f.campus_id <> r.campus_id;

-- 5. chk_sale_return_rights: the four rights exist and SUPER_ADMIN and ADMIN hold all of them (a row names a missing pair).
SELECT 'chk_sale_return_rights' AS check_name, r.code AS role_code, x.code AS permission_code
  FROM roles r
  JOIN (SELECT 'PHARM.RETURN.ACCESS' AS code UNION ALL SELECT 'PHARM.RETURN.VIEW' UNION ALL SELECT 'PHARM.RETURN.ADD'
        UNION ALL SELECT 'PHARM.RETURN.PRINT') AS x
 WHERE r.code IN ('SUPER_ADMIN', 'ADMIN')
   AND NOT EXISTS (SELECT 1 FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id
                    WHERE rp.role_id = r.id AND p.code = x.code);

-- 5b. chk_pharmacy_access_missing: a role that holds another PHARM.* right but not PHARM.ACCESS (the Pharmacy module gate, granted by 0152).
SELECT DISTINCT 'chk_pharmacy_access_missing' AS check_name, r.code AS role_code
  FROM role_permissions rp
  JOIN permissions p ON p.id = rp.permission_id AND p.code LIKE 'PHARM.%' AND p.code <> 'PHARM.ACCESS'
  JOIN roles r ON r.id = rp.role_id
 WHERE NOT EXISTS (SELECT 1 FROM role_permissions rp2 JOIN permissions p2 ON p2.id = rp2.permission_id
                    WHERE rp2.role_id = rp.role_id AND p2.code = 'PHARM.ACCESS');
