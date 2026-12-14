// Migration 0148 against the real schema (the throwaway test database): the GST rates master, the relaxed GST checks and the new supplier /
// item columns, through the app's own repositories.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import * as gstRateRepository from "@/features/gst-rate/repositories/gstRateRepository";
import * as masterRepository from "@/features/inventory/repositories/masterRepository";
import { campusId, closePool, one } from "../../../../test-support/integration-db.js";

let CAMPUS;
const created = [];
beforeAll(async () => {
  CAMPUS = await campusId();
});
afterAll(async () => {
  // The rate is unique per campus: remove the rows this file made so a second run can make them again.
  if (created.length) await db.query(`DELETE FROM gst_rates WHERE id IN (${created.map(() => "?").join(", ")})`, created);
  await closePool();
});

// A rate the seed does not have (50.00 to 99.99), different on every run.
const scratchRate = () => (50 + ((Date.now() + process.pid) % 5000) / 100).toFixed(2);
let counter = 0;
const code = (prefix, max) => `${prefix}${(process.pid % 1296).toString(36)}${Date.now().toString(36).slice(-4)}${(++counter).toString(36)}`.toUpperCase().slice(0, max);

describe("gstRateRepository on MySQL", () => {
  it("has the five starting rates for the campus, active from 2017-07-01 with no end", async () => {
    const rows = await gstRateRepository.listRates(CAMPUS);
    for (const rate of ["0.00", "5.00", "12.00", "18.00", "28.00"]) {
      expect(rows).toContainEqual(expect.objectContaining({ rate, effectiveFrom: "2017-07-01", effectiveTo: null }));
    }
  });

  it("round-trips a rate, its window and the active flag; the rate is found as a number", async () => {
    const rate = scratchRate();
    const id = await gstRateRepository.insertRate({ campusId: CAMPUS, rate, effectiveFrom: "2025-09-22", effectiveTo: null, createdBy: null });
    created.push(id);
    expect(await gstRateRepository.getRate(id)).toEqual({ id, campusId: CAMPUS, rate, effectiveFrom: "2025-09-22", effectiveTo: null, isActive: true });
    expect(await gstRateRepository.findRate(CAMPUS, String(Number(rate)))).toBe(id);
    await gstRateRepository.updateRate(id, { effectiveFrom: "2025-09-22", effectiveTo: "2026-03-31", isActive: false, updatedBy: null });
    expect(await gstRateRepository.getRate(id)).toMatchObject({ effectiveTo: "2026-03-31", isActive: false });
  });

  it("refuses the same rate twice in a campus (unique key) and an end before the start (check)", async () => {
    await expect(gstRateRepository.insertRate({ campusId: CAMPUS, rate: "5.00", effectiveFrom: "2017-07-01", createdBy: null })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(gstRateRepository.insertRate({ campusId: CAMPUS, rate: scratchRate(), effectiveFrom: "2025-09-22", effectiveTo: "2025-09-21", createdBy: null })).rejects.toBeTruthy();
  });
});

describe("migration 0148: relaxed GST checks and the new master columns", () => {
  it("a batch and a receipt line may carry any rate from 0 to 100 (40 is accepted, 101 refused)", async () => {
    const item = await one("SELECT id FROM items WHERE campus_id = ? LIMIT 1", [CAMPUS]);
    const batchNo = code("IT", 40);
    const [ok] = await db.execute("INSERT INTO stock_batches (campus_id, item_id, batch_no, expiry_date, unit_cost, mrp, gst_rate) VALUES (?, ?, ?, NULL, 1, 2, 40)", [
      CAMPUS,
      item.id,
      batchNo,
    ]);
    expect(Number(ok.insertId)).toBeGreaterThan(0);
    await expect(
      db.execute("INSERT INTO stock_batches (campus_id, item_id, batch_no, expiry_date, unit_cost, mrp, gst_rate) VALUES (?, ?, ?, NULL, 1, 2, 101)", [CAMPUS, item.id, `${batchNo}X`]),
    ).rejects.toBeTruthy();
  });

  it("round-trips the supplier's GSTIN, PAN, state code, drug licence and payment terms", async () => {
    const supplierCode = code("S", 10);
    const id = await masterRepository.insertSupplier({
      campusId: CAMPUS,
      code: supplierCode,
      name: `IT supplier ${supplierCode}`,
      contactName: null,
      mobileNo: null,
      email: null,
      address: null,
      gstin: "32AABCU9603R1ZM",
      pan: "AABCU9603R",
      stateCode: "32",
      drugLicenceNo: "KL-EKM-1",
      paymentTerms: "30 days",
      createdBy: null,
    });
    expect(await masterRepository.getSupplier(id)).toMatchObject({ gstin: "32AABCU9603R1ZM", pan: "AABCU9603R", stateCode: "32", drugLicenceNo: "KL-EKM-1", paymentTerms: "30 days" });
  });

  it("round-trips the item's HSN code, default GST rate, reorder quantity and preferred supplier", async () => {
    const category = await one("SELECT id FROM item_categories WHERE campus_id = ? LIMIT 1", [CAMPUS]);
    const supplierCode = code("P", 10);
    const supplierId = await masterRepository.insertSupplier({ campusId: CAMPUS, code: supplierCode, name: `IT preferred ${supplierCode}`, contactName: null, mobileNo: null, email: null, address: null, createdBy: null });
    const itemCode = code("IT", 15);
    const id = await masterRepository.insertItem({
      campusId: CAMPUS,
      code: itemCode,
      name: `IT item ${itemCode}`,
      categoryId: category.id,
      unit: "TAB",
      reorderLevel: 10,
      trackExpiry: true,
      hsnCode: "30049099",
      defaultGstRate: "5.00",
      reorderQuantity: 500,
      preferredSupplierId: supplierId,
      createdBy: null,
    });
    expect(await masterRepository.getItem(id)).toMatchObject({ hsnCode: "30049099", defaultGstRate: "5.00", reorderQuantity: 500, preferredSupplierId: supplierId });
    const before = await masterRepository.getItem(id);
    await masterRepository.updateItem(id, { ...before, hsnCode: null, defaultGstRate: null, reorderQuantity: 0, preferredSupplierId: null, updatedBy: null });
    expect(await masterRepository.getItem(id)).toMatchObject({ hsnCode: null, defaultGstRate: null, reorderQuantity: 0, preferredSupplierId: null });
  });

  // On a test database migrated while empty the roles are made by the seed after 0148 ran, so these rows come from the permission catalogue
  // the seed reads (Task 7 adds the codes there); on a live database 0148's own INSERT IGNORE grants them.
  it("gave the administrators the GST rates and store map rights", async () => {
    const [rows] = await db.query(
      `SELECT p.code FROM role_permissions rp JOIN roles r ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id
        WHERE r.code = 'SUPER_ADMIN' AND (p.code LIKE 'INV.GSTRATE.%' OR p.code LIKE 'INV.STOREMAP.%') ORDER BY p.code`,
    );
    expect(rows.map((r) => r.code)).toEqual(["INV.GSTRATE.ACCESS", "INV.GSTRATE.ADD", "INV.GSTRATE.EDIT", "INV.GSTRATE.VIEW", "INV.STOREMAP.ACCESS", "INV.STOREMAP.EDIT", "INV.STOREMAP.VIEW"]);
  });
});
