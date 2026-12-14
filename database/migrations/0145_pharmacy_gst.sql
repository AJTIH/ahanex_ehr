-- 0145_pharmacy_gst.sql
-- GST on pharmacy sales (decided 2026-12-12): the rate comes from the goods receipt (GRN) line of the batch; medicine prices (the batch MRP)
-- are exclusive of GST, so the tax is added on top of the discounted amount; the tax is split into CGST and SGST (half each).
--   purchase_receipt_lines.gst_rate  the GST % typed on the receipt line (0, 5, 12, 18 or 28 in the screen)
--   stock_batches.gst_rate           the same rate kept on the batch; a sale reads it from here, never from the screen
--   pharmacy_sale_lines              gst_rate, taxable_amount (net of the line discount and its share of the bill discount), cgst_amount, sgst_amount
--   pharmacy_sales                   cgst_total, sgst_total; total_amount is now the amount payable = gross - discounts + CGST + SGST
-- Existing batches, receipts and sales get 0 (no GST), so their totals stay as they were.
-- Tables: stock_batches, purchase_receipt_lines, pharmacy_sale_lines, pharmacy_sales (alter)

ALTER TABLE stock_batches
  ADD COLUMN gst_rate DECIMAL(5,2) NOT NULL DEFAULT 0 AFTER mrp,
  ADD CONSTRAINT chk_stock_batches_gst CHECK (gst_rate >= 0 AND gst_rate <= 28);

ALTER TABLE purchase_receipt_lines
  ADD COLUMN gst_rate DECIMAL(5,2) NOT NULL DEFAULT 0 AFTER mrp,
  ADD CONSTRAINT chk_purchase_receipt_lines_gst CHECK (gst_rate >= 0 AND gst_rate <= 28);

ALTER TABLE pharmacy_sale_lines
  ADD COLUMN gst_rate       DECIMAL(5,2)  NOT NULL DEFAULT 0 AFTER net_amount,
  ADD COLUMN taxable_amount DECIMAL(10,2) NULL AFTER gst_rate,
  ADD COLUMN cgst_amount    DECIMAL(10,2) NOT NULL DEFAULT 0 AFTER taxable_amount,
  ADD COLUMN sgst_amount    DECIMAL(10,2) NOT NULL DEFAULT 0 AFTER cgst_amount;

UPDATE pharmacy_sale_lines SET taxable_amount = net_amount WHERE taxable_amount IS NULL;
ALTER TABLE pharmacy_sale_lines MODIFY taxable_amount DECIMAL(10,2) NOT NULL;

ALTER TABLE pharmacy_sales
  ADD COLUMN cgst_total DECIMAL(10,2) NOT NULL DEFAULT 0 AFTER bill_discount_reason,
  ADD COLUMN sgst_total DECIMAL(10,2) NOT NULL DEFAULT 0 AFTER cgst_total,
  DROP CHECK chk_pharmacy_sales_amounts,
  ADD CONSTRAINT chk_pharmacy_sales_amounts CHECK (
    line_discount_total >= 0 AND bill_discount_amount >= 0 AND cgst_total >= 0 AND sgst_total >= 0
    AND total_amount = gross_amount - line_discount_total - bill_discount_amount + cgst_total + sgst_total);
