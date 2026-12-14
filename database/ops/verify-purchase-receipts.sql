-- verify-purchase-receipts.sql
-- Read-only checks after migration 0150 (Purchase & Pharmacy, Slice 2: purchase orders and goods receipts). SELECTs only: nothing here changes data.
-- Run it in the MySQL client against the database that was migrated (a copy of the real data first, then production), STRAIGHT AFTER the
-- migration and BEFORE anyone saves a purchase order or a goods receipt with the new code.
-- Every check returns ZERO rows when healthy; each row names the check in the check_name column.

-- 1. chk_receipt_without_store: a receipt with no store, a store that does not exist, is not a store, or belongs to another campus.
SELECT 'chk_receipt_without_store' AS check_name, r.id AS receipt_id, r.receipt_no, r.campus_id, r.department_id
  FROM purchase_receipts r
  LEFT JOIN departments d ON d.id = r.department_id
  LEFT JOIN organizations o ON o.id = d.organization_id
 WHERE r.department_id IS NULL OR d.id IS NULL OR d.is_store = 0 OR o.campus_id <> r.campus_id;

-- 2. chk_receipt_lines_differ_from_total: for a migrated receipt the lines' line_total must add up to total_amount - round_off (round_off is 0
--    for every migrated row). A row here means the old receipt's total did not equal the sum of its lines (a hand fix or an old bug): look at it.
SELECT 'chk_receipt_lines_differ_from_total' AS check_name, r.id AS receipt_id, r.receipt_no, r.total_amount, r.round_off,
       COALESCE(SUM(l.line_total), 0) AS lines_total
  FROM purchase_receipts r
  LEFT JOIN purchase_receipt_lines l ON l.receipt_id = r.id
 GROUP BY r.id, r.receipt_no, r.total_amount, r.round_off
HAVING COALESCE(SUM(l.line_total), 0) <> r.total_amount - r.round_off;

-- 3. chk_receipt_not_direct: right after the migration every existing receipt is DIRECT (no PO existed before 0150), with no PO, no tax and no
--    round-off, and taxable_total equal to total_amount.
SELECT 'chk_receipt_not_direct' AS check_name, r.id AS receipt_id, r.receipt_no, r.receipt_type, r.po_id
  FROM purchase_receipts r
 WHERE r.receipt_type <> 'DIRECT' OR r.po_id IS NOT NULL;

SELECT 'chk_receipt_migrated_money' AS check_name, r.id AS receipt_id, r.receipt_no, r.total_amount, r.taxable_total,
       r.discount_total, r.cgst_total, r.sgst_total, r.igst_total, r.round_off
  FROM purchase_receipts r
 WHERE r.taxable_total <> r.total_amount OR r.discount_total <> 0 OR r.cgst_total <> 0 OR r.sgst_total <> 0 OR r.igst_total <> 0 OR r.round_off <> 0;

-- 4. chk_receipt_line_migrated_money: every existing line has taxable_amount = line_total = line_amount, no tax, no discount, no free
--    quantity and no PO line.
SELECT 'chk_receipt_line_migrated_money' AS check_name, l.id AS line_id, l.receipt_id, l.line_amount, l.taxable_amount, l.line_total
  FROM purchase_receipt_lines l
 WHERE l.taxable_amount <> l.line_amount OR l.line_total <> l.line_amount
    OR l.cgst_amount <> 0 OR l.sgst_amount <> 0 OR l.igst_amount <> 0
    OR l.discount_percent <> 0 OR l.free_quantity <> 0 OR l.po_line_id IS NOT NULL;

-- 5. chk_purchase_rights: the fourteen Purchase rights exist and SUPER_ADMIN and ADMIN hold all of them (a row names a missing pair).
SELECT 'chk_purchase_rights' AS check_name, r.code AS role_code, x.code AS permission_code
  FROM roles r
  JOIN (SELECT 'PUR.ACCESS' AS code UNION ALL SELECT 'PUR.PO.ACCESS' UNION ALL SELECT 'PUR.PO.VIEW' UNION ALL SELECT 'PUR.PO.ADD'
        UNION ALL SELECT 'PUR.PO.EDIT' UNION ALL SELECT 'PUR.PO.CANCEL.ADD' UNION ALL SELECT 'PUR.PO.CLOSE.ADD' UNION ALL SELECT 'PUR.PO.PRINT'
        UNION ALL SELECT 'PUR.REORDER.ACCESS' UNION ALL SELECT 'PUR.REORDER.ADD' UNION ALL SELECT 'PUR.GRN.ACCESS' UNION ALL SELECT 'PUR.GRN.VIEW'
        UNION ALL SELECT 'PUR.GRN.ADD' UNION ALL SELECT 'PUR.GRN.PRINT') AS x
 WHERE r.code IN ('SUPER_ADMIN', 'ADMIN')
   AND NOT EXISTS (SELECT 1 FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id
                    WHERE rp.role_id = r.id AND p.code = x.code);

-- 6. chk_receipt_right_not_copied: a role holding an INV.RECEIPT right without the matching PUR.GRN right or without PUR.ACCESS.
SELECT 'chk_receipt_right_not_copied' AS check_name, rp.role_id, op.code AS has_right, x.needs AS missing_right
  FROM role_permissions rp
  JOIN permissions op ON op.id = rp.permission_id
  JOIN (SELECT 'INV.RECEIPT.ACCESS' AS old_code, 'PUR.GRN.ACCESS' AS needs UNION ALL SELECT 'INV.RECEIPT.VIEW', 'PUR.GRN.VIEW'
        UNION ALL SELECT 'INV.RECEIPT.ADD', 'PUR.GRN.ADD'
        UNION ALL SELECT 'INV.RECEIPT.ACCESS', 'PUR.ACCESS' UNION ALL SELECT 'INV.RECEIPT.VIEW', 'PUR.ACCESS'
        UNION ALL SELECT 'INV.RECEIPT.ADD', 'PUR.ACCESS') AS x ON x.old_code = op.code
 WHERE NOT EXISTS (SELECT 1 FROM role_permissions rp2 JOIN permissions np ON np.id = rp2.permission_id
                    WHERE rp2.role_id = rp.role_id AND np.code = x.needs);
