import { describe, expect, it } from "vitest";
import { copySchema, gridQuerySchema, publishSchema, saveSchema } from "../validations/roster-validation";

describe("gridQuerySchema", () => {
  it("turns a month into its first and last day", () => {
    const q = gridQuerySchema.parse({ departmentId: "5", mode: "month", month: "2027-02" });
    expect(q).toMatchObject({ departmentId: 5, mode: "month", from: "2027-02-01", to: "2027-02-28", page: 1, q: "" });
  });

  it("treats the empty from / to the page sends in month mode (and an empty month in range mode) as not given", () => {
    expect(gridQuerySchema.parse({ departmentId: 5, mode: "month", month: "2027-03", from: "", to: "" })).toMatchObject({ from: "2027-03-01", to: "2027-03-31" });
    expect(gridQuerySchema.parse({ departmentId: 5, mode: "range", month: "", from: "2027-03-01", to: "2027-03-10" })).toMatchObject({ from: "2027-03-01", to: "2027-03-10" });
    expect(gridQuerySchema.safeParse({ departmentId: 5, mode: "range", from: "", to: "" }).success).toBe(false);
  });

  it("accepts a range of 31 days, also across a year end", () => {
    expect(gridQuerySchema.parse({ departmentId: 5, mode: "range", from: "2027-12-20", to: "2028-01-19" })).toMatchObject({ from: "2027-12-20", to: "2028-01-19" });
  });

  it("refuses a range of 32 days, a backwards range, and a missing end", () => {
    expect(gridQuerySchema.safeParse({ departmentId: 5, mode: "range", from: "2027-03-01", to: "2027-04-01" }).success).toBe(false);
    expect(gridQuerySchema.safeParse({ departmentId: 5, mode: "range", from: "2027-03-10", to: "2027-03-09" }).success).toBe(false);
    expect(gridQuerySchema.safeParse({ departmentId: 5, mode: "range", from: "2027-03-10" }).success).toBe(false);
    const result = gridQuerySchema.safeParse({ departmentId: 5, mode: "range", from: "2027-03-01", to: "2027-04-01" });
    expect(result.error.issues[0].message).toBe("Choose at most 31 days.");
  });

  it("refuses a bad month, a bad date, a bad department and a page size above 50", () => {
    expect(gridQuerySchema.safeParse({ departmentId: 5, mode: "month", month: "2027-13" }).success).toBe(false);
    expect(gridQuerySchema.safeParse({ departmentId: 5, mode: "month", month: "March" }).success).toBe(false);
    expect(gridQuerySchema.safeParse({ departmentId: 5, mode: "range", from: "2027-02-30", to: "2027-03-02" }).success).toBe(false);
    expect(gridQuerySchema.safeParse({ departmentId: 0, mode: "month", month: "2027-03" }).success).toBe(false);
    expect(gridQuerySchema.safeParse({ departmentId: 5, mode: "month", month: "2027-03", size: 51 }).success).toBe(false);
  });
});

const cell = (over = {}) => ({ employmentId: 1, date: "2027-03-05", shiftId: 7, ...over });

describe("saveSchema", () => {
  it("accepts a change and a clear (shiftId null)", () => {
    const parsed = saveSchema.parse({ departmentId: 5, changes: [cell(), cell({ date: "2027-03-06", shiftId: null })], tokens: { "2027-03-01": null } });
    expect(parsed.changes).toHaveLength(2);
    expect(parsed.changes[1].shiftId).toBeNull();
  });

  it("refuses an empty save, a duplicated cell, a bad date and more than 2000 cells", () => {
    expect(saveSchema.safeParse({ departmentId: 5, changes: [], tokens: {} }).success).toBe(false);
    expect(saveSchema.safeParse({ departmentId: 5, changes: [cell(), cell({ shiftId: 8 })], tokens: {} }).success).toBe(false);
    expect(saveSchema.safeParse({ departmentId: 5, changes: [cell({ date: "2027-02-30" })], tokens: {} }).success).toBe(false);
    const many = Array.from({ length: 2001 }, (_, i) => cell({ employmentId: i + 1 }));
    expect(saveSchema.safeParse({ departmentId: 5, changes: many, tokens: {} }).success).toBe(false);
    const ok = Array.from({ length: 2000 }, (_, i) => cell({ employmentId: i + 1 }));
    expect(saveSchema.safeParse({ departmentId: 5, changes: ok, tokens: {} }).success).toBe(true);
  });

  it("only accepts tokens keyed by the 1st of a month", () => {
    expect(saveSchema.safeParse({ departmentId: 5, changes: [cell()], tokens: { "2027-03-05": null } }).success).toBe(false);
  });
});

describe("publishSchema and copySchema", () => {
  it("publish needs the month's 1st and a token", () => {
    expect(publishSchema.safeParse({ departmentId: 5, month: "2027-03-01", token: "2027-03-01T10:00:00.000Z" }).success).toBe(true);
    expect(publishSchema.safeParse({ departmentId: 5, month: "2027-03-02", token: "x" }).success).toBe(false);
    expect(publishSchema.safeParse({ departmentId: 5, month: "2027-03-01", token: "" }).success).toBe(false);
  });

  it("copy defaults to a real run and accepts a dry run", () => {
    expect(copySchema.parse({ departmentId: 5, month: "2027-03-01" }).dryRun).toBe(false);
    expect(copySchema.parse({ departmentId: 5, month: "2027-03-01", dryRun: true }).dryRun).toBe(true);
  });
});
