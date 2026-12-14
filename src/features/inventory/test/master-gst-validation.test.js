import { describe, expect, it } from "vitest";
import { isValidGstin } from "../rules/stock-rules.js";
import { createItemSchema, createSupplierSchema, updateItemSchema, updateSupplierSchema } from "../validations/inventory-validation.js";

const GSTIN = "32AABCU9603R1ZM"; // Kerala (32)

describe("isValidGstin", () => {
  it("accepts a well-formed GSTIN with a state code from 01 to 38", () => {
    expect(isValidGstin(GSTIN)).toBe(true);
    expect(isValidGstin("01AABCU9603R1ZM")).toBe(true);
    expect(isValidGstin("38AABCU9603RAZ5")).toBe(true);
  });

  it("refuses the wrong length, a bad state code, lower case, a missing Z and a 0 registration number", () => {
    for (const bad of ["", "32AABCU9603R1Z", "32AABCU9603R1ZMX", "00AABCU9603R1ZM", "39AABCU9603R1ZM", "32aabcu9603r1zm", "32AABCU9603R1YM", "32AABCU9603R0ZM", "3XAABCU9603R1ZM", null, 32]) {
      expect(isValidGstin(bad)).toBe(false);
    }
  });
});

describe("supplier GST fields", () => {
  const supplier = { code: "medco", name: "MedCo" };

  it("upper-cases GSTIN and PAN and turns blanks into null", () => {
    expect(createSupplierSchema.parse({ ...supplier, gstin: " 32aabcu9603r1zm ", pan: "aabcu9603r", stateCode: "32", drugLicenceNo: " KL-EKM-123 ", paymentTerms: "30 days" })).toMatchObject({
      code: "MEDCO",
      gstin: GSTIN,
      pan: "AABCU9603R",
      stateCode: "32",
      drugLicenceNo: "KL-EKM-123",
      paymentTerms: "30 days",
    });
    expect(createSupplierSchema.parse({ ...supplier, gstin: "", pan: "", stateCode: "", drugLicenceNo: "", paymentTerms: "" })).toMatchObject({
      gstin: null,
      pan: null,
      stateCode: null,
      drugLicenceNo: null,
      paymentTerms: null,
    });
  });

  it("refuses a bad GSTIN with a readable message", () => {
    const result = createSupplierSchema.safeParse({ ...supplier, gstin: "32AABCU9603R1Z" });
    expect(result.success).toBe(false);
    expect(result.error.issues[0]).toMatchObject({ path: ["gstin"], message: "Enter a valid 15-character GSTIN, for example 32AABCU9603R1ZM." });
  });

  it("needs the state code to equal the first two digits of the GSTIN when both are given", () => {
    const result = createSupplierSchema.safeParse({ ...supplier, gstin: GSTIN, stateCode: "29" });
    expect(result.success).toBe(false);
    expect(result.error.issues[0]).toMatchObject({ path: ["stateCode"], message: "The state code must match the GSTIN (32)." });
    expect(updateSupplierSchema.safeParse({ ...supplier, gstin: GSTIN, stateCode: "29", isActive: true }).success).toBe(false);
    // Either one alone is fine.
    expect(createSupplierSchema.safeParse({ ...supplier, gstin: GSTIN }).success).toBe(true);
    expect(createSupplierSchema.safeParse({ ...supplier, stateCode: "29" }).success).toBe(true);
  });

  it("needs a two-digit state code and a 10-character PAN", () => {
    expect(createSupplierSchema.safeParse({ ...supplier, stateCode: "3" }).success).toBe(false);
    expect(createSupplierSchema.safeParse({ ...supplier, stateCode: "KL" }).success).toBe(false);
    expect(createSupplierSchema.safeParse({ ...supplier, pan: "AABCU9603" }).success).toBe(false);
    expect(createSupplierSchema.safeParse({ ...supplier, pan: "1ABCU9603R" }).success).toBe(false);
  });

  it("limits the drug licence number to 40 and the payment terms to 60 characters", () => {
    expect(createSupplierSchema.safeParse({ ...supplier, drugLicenceNo: "x".repeat(41) }).success).toBe(false);
    expect(createSupplierSchema.safeParse({ ...supplier, paymentTerms: "x".repeat(61) }).success).toBe(false);
  });
});

describe("item purchase fields", () => {
  const item = { code: "PARA500", name: "Paracetamol", categoryId: "1", unit: "TAB", reorderLevel: "0", trackExpiry: true };

  it("accepts an HSN code of 4, 6 or 8 digits and nothing else", () => {
    for (const hsn of ["3004", "300490", "30049099"]) expect(createItemSchema.parse({ ...item, hsnCode: hsn }).hsnCode).toBe(hsn);
    for (const hsn of ["300", "30049", "3004909", "300490991", "30A4"]) {
      const result = createItemSchema.safeParse({ ...item, hsnCode: hsn });
      expect(result.success).toBe(false);
      expect(result.error.issues[0]).toMatchObject({ path: ["hsnCode"], message: "Enter the HSN code: 4, 6 or 8 digits." });
    }
  });

  it("keeps the default GST rate with two decimals, the reorder quantity and the preferred supplier; blanks are not set", () => {
    expect(createItemSchema.parse({ ...item, defaultGstRate: "12", reorderQuantity: "500", preferredSupplierId: "4" })).toMatchObject({
      defaultGstRate: "12.00",
      reorderQuantity: 500,
      preferredSupplierId: 4,
    });
    expect(updateItemSchema.parse({ ...item, isActive: true, hsnCode: "", defaultGstRate: "", reorderQuantity: "", preferredSupplierId: "" })).toMatchObject({
      hsnCode: null,
      defaultGstRate: null,
      reorderQuantity: 0,
      preferredSupplierId: null,
    });
  });

  it("refuses a default GST rate outside 0-100, a negative or fractional reorder quantity", () => {
    expect(createItemSchema.safeParse({ ...item, defaultGstRate: "101" }).success).toBe(false);
    expect(createItemSchema.safeParse({ ...item, reorderQuantity: "-1" }).success).toBe(false);
    expect(createItemSchema.safeParse({ ...item, reorderQuantity: "2.5" }).success).toBe(false);
  });
});
