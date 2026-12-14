-- verify-purchase-returns.sql
-- Read-only checks after migration 0151 (Purchase & Pharmacy, Slice 3: purchase returns and stock transfers). SELECTs only: nothing here changes data.
-- Run it in the MySQL client against the database that was migrated (a copy of the real data first, then production), straight after the
-- migration (all four tables are empty then) and again from time to time once returns and transfers are being saved.
-- Every check returns ZERO rows when healthy; each row names the check in the check_name column.

-- 1. chk_return_total_differs_from_lines: a return whose header money is not the sum of its lines (each total column against its line column;
--    total_amount = line totals + round_off). A return with no line at all also shows here.
SELECT 'chk_return_total_differs_from_lines' AS check_name, r.id AS return_id, r.return_no, r.taxable_total, r.cgst_total, r.sgst_total,
       r.igst_total, r.round_off, r.total_amount, COALESCE(SUM(l.line_total), 0) AS lines_total, COUNT(l.id) AS line_count
  FROM purchase_returns r
  LEFT JOIN purchase_return_lines l ON l.return_id = r.id
 GROUP BY r.id, r.return_no, r.taxable_total, r.cgst_total, r.sgst_total, r.igst_total, r.round_off, r.total_amount
HAVING COUNT(l.id) = 0
    OR COALESCE(SUM(l.taxable_amount), 0) <> r.taxable_total
    OR COALESCE(SUM(l.cgst_amount), 0) <> r.cgst_total
    OR COALESCE(SUM(l.sgst_amount), 0) <> r.sgst_total
    OR COALESCE(SUM(l.igst_amount), 0) <> r.igst_total
    OR COALESCE(SUM(l.line_total), 0) + r.round_off <> r.total_amount;

-- 2. chk_return_line_not_of_receipt: a return line whose receipt line belongs to another receipt than the return's, or whose item or batch is not
--    the receipt line's own.
SELECT 'chk_return_line_not_of_receipt' AS check_name, l.id AS line_id, l.return_id, r.return_no, r.receipt_id AS return_receipt_id,
       rl.receipt_id AS line_receipt_id, l.item_id, rl.item_id AS receipt_line_item_id, l.batch_id, rl.batch_id AS receipt_line_batch_id
  FROM purchase_return_lines l
  JOIN purchase_returns r ON r.id = l.return_id
  JOIN purchase_receipt_lines rl ON rl.id = l.receipt_line_id
 WHERE rl.receipt_id <> r.receipt_id OR rl.item_id <> l.item_id OR rl.batch_id <> l.batch_id;

-- 2b. chk_return_not_of_receipt_header: a return whose supplier or store is not the receipt's, or whose campus differs from the receipt's.
SELECT 'chk_return_not_of_receipt_header' AS check_name, r.id AS return_id, r.return_no, r.campus_id, pr.campus_id AS receipt_campus_id,
       r.supplier_id, pr.supplier_id AS receipt_supplier_id, r.department_id, pr.department_id AS receipt_department_id
  FROM purchase_returns r
  JOIN purchase_receipts pr ON pr.id = r.receipt_id
 WHERE pr.campus_id <> r.campus_id OR pr.supplier_id <> r.supplier_id OR pr.department_id <> r.department_id;

-- 3. chk_return_exceeds_received: per receipt line, the units returned (all returns together) are more than were received (quantity + free_quantity).
SELECT 'chk_return_exceeds_received' AS check_name, rl.id AS receipt_line_id, rl.receipt_id, rl.quantity + rl.free_quantity AS received_quantity,
       SUM(l.quantity) AS returned_quantity
  FROM purchase_return_lines l
  JOIN purchase_receipt_lines rl ON rl.id = l.receipt_line_id
 GROUP BY rl.id, rl.receipt_id, rl.quantity, rl.free_quantity
HAVING SUM(l.quantity) > rl.quantity + rl.free_quantity;

-- 3b. chk_return_credit_exceeds_billed: per receipt line, the credited units are more than the units billed (quantity), or the credit taxable
--     amount is more than the receipt line's taxable amount, or the credited CGST + SGST + IGST is more than the line's own CGST + SGST + IGST.
SELECT 'chk_return_credit_exceeds_billed' AS check_name, rl.id AS receipt_line_id, rl.receipt_id, rl.quantity AS billed_quantity,
       SUM(l.credit_quantity) AS credited_quantity, rl.taxable_amount, SUM(l.taxable_amount) AS credited_taxable,
       rl.cgst_amount + rl.sgst_amount + rl.igst_amount AS line_tax,
       SUM(l.cgst_amount + l.sgst_amount + l.igst_amount) AS credited_tax
  FROM purchase_return_lines l
  JOIN purchase_receipt_lines rl ON rl.id = l.receipt_line_id
 GROUP BY rl.id, rl.receipt_id, rl.quantity, rl.taxable_amount, rl.cgst_amount, rl.sgst_amount, rl.igst_amount
HAVING SUM(l.credit_quantity) > rl.quantity OR SUM(l.taxable_amount) > rl.taxable_amount
    OR SUM(l.cgst_amount + l.sgst_amount + l.igst_amount) > rl.cgst_amount + rl.sgst_amount + rl.igst_amount;

-- 4. chk_transfer_batch_other_campus: a transfer line whose batch is not of the transfer's campus (or whose item is not the batch's item).
SELECT 'chk_transfer_batch_other_campus' AS check_name, l.id AS line_id, l.transfer_id, t.transfer_no, t.campus_id AS transfer_campus_id,
       b.campus_id AS batch_campus_id, l.item_id, b.item_id AS batch_item_id
  FROM stock_transfer_lines l
  JOIN stock_transfers t ON t.id = l.transfer_id
  JOIN stock_batches b ON b.id = l.batch_id
 WHERE b.campus_id <> t.campus_id OR b.item_id <> l.item_id;

-- 5. chk_transfer_same_store: a transfer from a store to itself (the table check refuses it; this finds one that got in some other way).
SELECT 'chk_transfer_same_store' AS check_name, t.id AS transfer_id, t.transfer_no, t.from_department_id, t.to_department_id
  FROM stock_transfers t
 WHERE t.from_department_id = t.to_department_id;

-- 5b. chk_transfer_store_other_campus: a transfer whose from or to store is of another campus than the transfer's. (is_store is not checked: a
--     store switched off later must not flag the valid old transfers made while it was a store.)
SELECT 'chk_transfer_store_other_campus' AS check_name, t.id AS transfer_id, t.transfer_no, t.campus_id, s.id AS department_id
  FROM stock_transfers t
  JOIN departments s ON s.id IN (t.from_department_id, t.to_department_id)
  JOIN organizations o ON o.id = s.organization_id
 WHERE o.campus_id <> t.campus_id;

-- 6. chk_return_transfer_rights: the eight rights exist and SUPER_ADMIN and ADMIN hold all of them (a row names a missing pair).
SELECT 'chk_return_transfer_rights' AS check_name, r.code AS role_code, x.code AS permission_code
  FROM roles r
  JOIN (SELECT 'PUR.RETURN.ACCESS' AS code UNION ALL SELECT 'PUR.RETURN.VIEW' UNION ALL SELECT 'PUR.RETURN.ADD' UNION ALL SELECT 'PUR.RETURN.PRINT'
        UNION ALL SELECT 'PUR.TRANSFER.ACCESS' UNION ALL SELECT 'PUR.TRANSFER.VIEW' UNION ALL SELECT 'PUR.TRANSFER.ADD'
        UNION ALL SELECT 'PUR.TRANSFER.PRINT') AS x
 WHERE r.code IN ('SUPER_ADMIN', 'ADMIN')
   AND NOT EXISTS (SELECT 1 FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id
                    WHERE rp.role_id = r.id AND p.code = x.code);
